'use strict';

// Stage 44: isolated PostgreSQL 13 integration and two-session race regression.
const { Client } = require('../api-v2/node_modules/pg');
const { randomUUID, randomBytes, createHash } = require('node:crypto');
const cs = process.env.PG_TEST_URL || process.env.DATABASE_URL;
const cfg = cs ? { connectionString: cs } : {
  host: process.env.PGHOST, port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE
};
if (!cfg.host && !cfg.connectionString) throw new Error('PostgreSQL connection variables required');
const db = () => new Client({ ...cfg, ssl: false });
const sha = value => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('base64url');

async function expectCode(promise, code, label) {
  let caught = false;
  try { await promise; }
  catch (error) { caught = error.code === code; if (!caught) throw error; }
  if (!caught) throw new Error(label + ' did not fail with ' + code);
}
async function adjust(c, sessionDigest, proofDigest, productId, delta, reason='cycle count correction') {
  return c.query(
    'SELECT mahgold_private.admin_adjust_inventory($1,$2,$3::uuid,$4::integer,$5) AS data',
    [sessionDigest, proofDigest, productId, delta, reason]
  );
}
async function asApi(c, fn) {
  await c.query('SET ROLE mahgoldi_mahgold_api');
  try { return await fn(); } finally { await c.query('RESET ROLE'); }
}

async function main() {
  const a=db(), b=db();
  await Promise.all([a.connect(),b.connect()]);
  const adminId=randomUUID(), customerId=randomUUID(), productId=randomUUID(), raceProductId=randomUUID();
  const rawSession=token(), sessionDigest=sha(rawSession);
  const proofValues=Array.from({length:7},token), proofDigests=proofValues.map(sha);
  try {
    await a.query(
      "INSERT INTO public.app_users(id,email,role) VALUES($1,$2,'admin'),($3,$4,'customer')",
      [adminId,adminId+'@example.test',customerId,customerId+'@example.test']
    );
    await a.query('INSERT INTO public.store_admins(user_id) VALUES($1)',[adminId]);
    await a.query(
      "INSERT INTO mahgold_private.auth_sessions(user_id,token_digest,csrf_digest,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')",
      [adminId,sessionDigest,'b'.repeat(64)]
    );
    await a.query(
      "INSERT INTO mahgold_private.admin_step_up(user_id,proof_digest,action_scope,expires_at) VALUES " +
      "($1,$2,'inventory.adjust',now()+interval '2 minutes')," +
      "($1,$3,'inventory.adjust',now()+interval '2 minutes')," +
      "($1,$4,'inventory.adjust',now()+interval '2 minutes')," +
      "($1,$5,'inventory.adjust',now()+interval '2 minutes')," +
      "($1,$6,'orders.status',now()+interval '2 minutes')," +
      "($1,$7,'inventory.adjust',now()+interval '2 minutes')," +
      "($1,$8,'inventory.adjust',now()+interval '2 minutes')",
      [adminId,...proofDigests]
    );
    await a.query(
      "INSERT INTO public.products(id,name,category,stock,price_toman) VALUES " +
      "($1,'Inventory adjustment fixture','انگشتر',5,1000),($2,'Inventory race fixture','دستبند',5,1000)",
      [productId,raceProductId]
    );

    const plus=await asApi(a,()=>adjust(a,sessionDigest,proofDigests[0],productId,3,'physical count +3'));
    if (plus.rows[0].data.stock_before!==5 || plus.rows[0].data.stock_after!==8 ||
        plus.rows[0].data.delta_units!==3) throw new Error('stock addition result mismatch');

    const minus=await asApi(a,()=>adjust(a,sessionDigest,proofDigests[1],productId,-2,'damaged item -2'));
    if (minus.rows[0].data.stock_before!==8 || minus.rows[0].data.stock_after!==6) {
      throw new Error('stock removal result mismatch');
    }

    await asApi(a,async()=>{
      await expectCode(adjust(a,sessionDigest,proofDigests[2],productId,0), '22023','zero adjustment');
      await expectCode(adjust(a,sessionDigest,proofDigests[2],productId,1,'   '), '22023','blank reason');
      await expectCode(adjust(a,sessionDigest,proofDigests[2],productId,1,'x'.repeat(501)), '22023','oversized reason');
      await expectCode(adjust(a,sessionDigest,proofDigests[2],productId,-7,'excess removal'), '22023','removal below zero');
      await expectCode(adjust(a,sessionDigest,proofDigests[4],productId,1,'wrong scope'), '42501','wrong-scope proof');
      await expectCode(adjust(a,sessionDigest,proofDigests[0],productId,1,'proof replay'), '42501','proof replay');
    });

    const ledger=await a.query(
      'SELECT admin_user_id,delta_units,stock_before,stock_after,reason FROM mahgold_private.inventory_adjustment_audit WHERE product_id=$1 ORDER BY id',
      [productId]
    );
    if (ledger.rowCount!==2 || ledger.rows[0].admin_user_id!==adminId ||
        ledger.rows[0].stock_before!==5 || ledger.rows[0].stock_after!==8 ||
        ledger.rows[1].stock_before!==8 || ledger.rows[1].stock_after!==6) {
      throw new Error('inventory ledger actor or before/after chain mismatch');
    }


    const history=await asApi(a,()=>a.query(
      'SELECT mahgold_private.admin_list_inventory_adjustments($1,$2::uuid,$3::integer,$4::integer) AS data',
      [sessionDigest,productId,1,0]
    ));
    const historyData=history.rows[0].data;
    if(historyData.total!==2 || historyData.items.length!==1 || historyData.has_more!==true ||
       historyData.items[0].admin_user_id!==undefined ||
       historyData.items[0].product_name!=='Inventory adjustment fixture' ||
       historyData.items[0].admin_email!==adminId+'@example.test' ||
       historyData.items[0].stock_before!==8 || historyData.items[0].stock_after!==6) {
      throw new Error('admin inventory history pagination/filter/result mismatch');
    }
    const emptyHistory=await asApi(a,()=>a.query(
      'SELECT mahgold_private.admin_list_inventory_adjustments($1,$2::uuid,$3::integer,$4::integer) AS data',
      [sessionDigest,randomUUID(),50,0]
    ));
    if(emptyHistory.rows[0].data.total!==0 || emptyHistory.rows[0].data.items.length!==0)
      throw new Error('empty inventory history filter mismatch');
    await asApi(a,async()=>{
      await expectCode(a.query('SELECT mahgold_private.admin_list_inventory_adjustments($1,NULL,101,0)',[sessionDigest]),'22023','history limit validation');
      await expectCode(a.query('SELECT mahgold_private.admin_list_inventory_adjustments($1,NULL,50,100001)',[sessionDigest]),'22023','history offset validation');
    });

    // Concurrent removals of four units from five must yield one winner only.
    let ready=0, release;
    const gate=new Promise(resolve=>{release=resolve;});
    async function race(c, proof) {
      await c.query('SET ROLE mahgoldi_mahgold_api');
      try {
        ready++; if(ready===2) release(); await gate;
        return await adjust(c,sessionDigest,proof,raceProductId,-4,'concurrent test removal');
      } finally { await c.query('RESET ROLE'); }
    }
    const raceResults=await Promise.allSettled([
      race(a,proofDigests[5]),race(b,proofDigests[6])
    ]);
    const winners=raceResults.filter(x=>x.status==='fulfilled').length;
    const rejected=raceResults.filter(x=>x.status==='rejected');
    if(winners!==1 || rejected.length!==1 || rejected[0].reason.code!=='22023') {
      throw new Error('concurrent adjustment did not produce exactly one safe winner');
    }
    const raceState=await a.query(
      'SELECT stock,(SELECT count(*)::int FROM mahgold_private.inventory_adjustment_audit WHERE product_id=$1) AS entries FROM public.products WHERE id=$1',
      [raceProductId]
    );
    if(raceState.rows[0].stock!==1 || raceState.rows[0].entries!==1) {
      throw new Error('concurrent adjustment stock/ledger invariant failed');
    }

    await asApi(a,async()=>{
      await expectCode(a.query('UPDATE public.products SET stock=99 WHERE id=$1',[productId]),'42501','direct products UPDATE');
      await expectCode(a.query('SELECT * FROM mahgold_private.inventory_adjustment_audit'),'42501','direct ledger SELECT');
      await expectCode(a.query('INSERT INTO mahgold_private.inventory_adjustment_audit(admin_user_id,product_id,step_up_id,delta_units,stock_before,stock_after,reason) VALUES($1,$2,$3,1,1,2,\'bypass\')',[adminId,productId,randomUUID()]),'42501','direct ledger INSERT');
    });

    console.log('PASS: Stage 45 read-only inventory history filtering/pagination and bounds; Stage 44 MFA scope and one-time proof; positive/negative adjustments; validation; immutable audit; no-negative-stock concurrency; API direct DML denied');
  } finally {
    await a.query('RESET ROLE').catch(()=>{});
    await a.query('DELETE FROM mahgold_private.inventory_adjustment_audit WHERE product_id=ANY($1::uuid[])',[[productId,raceProductId]]).catch(()=>{});
    await a.query('DELETE FROM public.products WHERE id=ANY($1::uuid[])',[[productId,raceProductId]]).catch(()=>{});
    await a.query('DELETE FROM mahgold_private.admin_step_up WHERE user_id=$1',[adminId]).catch(()=>{});
    await a.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=$1',[sessionDigest]).catch(()=>{});
    await a.query('DELETE FROM public.store_admins WHERE user_id=$1',[adminId]).catch(()=>{});
    await a.query('DELETE FROM public.app_users WHERE id=ANY($1::uuid[])',[[adminId,customerId]]).catch(()=>{});
    await Promise.all([a.end(),b.end()]);
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});

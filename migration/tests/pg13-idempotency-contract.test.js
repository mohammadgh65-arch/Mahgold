'use strict';

// Disposable PostgreSQL contract regression only; not a production idempotency service/API.
// Simulates the required atomic key-claim + durable response behavior with two independent sessions.
const { Client } = require('../api-v2/node_modules/pg');
const { randomUUID } = require('node:crypto');
const connectionString = process.env.PG_TEST_URL || process.env.DATABASE_URL;
const config = connectionString ? { connectionString } : {
  host: process.env.PGHOST, port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE,
};
if (!config.host && !config.connectionString) throw new Error('PostgreSQL connection variables required');
const client = () => new Client({ ...config, ssl: false });

async function claimAndStore(c, key, fingerprint, payload) {
  await c.query('BEGIN');
  try {
    const id = randomUUID();
    const result = await c.query(
      `INSERT INTO public.orders
       (id,customer_name,customer_phone,subtotal_toman,total_toman,idempotency_key,idempotency_fingerprint,idempotency_response)
       VALUES ($1,'CI idempotency','+10000000000',1000,1000,$2,$3,$4::jsonb)
       ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
       RETURNING id`,
      [id, key, fingerprint, JSON.stringify(payload)]
    );
    if (result.rowCount === 1) {
      await c.query('COMMIT');
      return { kind: 'created', id };
    }
    const existing = await c.query(
      'SELECT id,idempotency_fingerprint,idempotency_response FROM public.orders WHERE idempotency_key=$1',
      [key]
    );
    if (existing.rowCount !== 1) throw new Error('unique-key conflict row not visible after insert');
    const row = existing.rows[0];
    if (row.idempotency_fingerprint !== fingerprint) {
      await c.query('ROLLBACK');
      return { kind: 'conflict' };
    }
    await c.query('COMMIT');
    return { kind: 'replay', id: row.id, response: row.idempotency_response };
  } catch (e) {
    await c.query('ROLLBACK').catch(()=>{});
    throw e;
  }
}

async function main() {
  const a=client(), b=client();
  await Promise.all([a.connect(),b.connect()]);
  const key=randomUUID(), fingerprint='sha256:fixture-canonical-request', response={order_id:randomUUID(),status:'pending'};
  let orderId;
  try {
    let ready=0, release;
    const gate=new Promise(resolve=>release=resolve);
    async function run(c) { ready++; if(ready===2)release(); await gate; return claimAndStore(c,key,fingerprint,response); }
    const [x,y]=await Promise.all([run(a),run(b)]);
    if (!([x.kind,y.kind].includes('created') && [x.kind,y.kind].includes('replay'))) {
      throw new Error('same-key race must yield one create and one replay: '+JSON.stringify([x,y]));
    }
    orderId=x.kind==='created'?x.id:y.id;
    const replay=await claimAndStore(a,key,fingerprint,response);
    if(replay.kind!=='replay'||replay.id!==orderId) throw new Error('same fingerprint did not replay same durable order');
    const conflict=await claimAndStore(b,key,'sha256:different-payload',{other:true});
    if(conflict.kind!=='conflict') throw new Error('key reused with different fingerprint must conflict');
    const count=await a.query('SELECT count(*)::int AS n FROM public.orders WHERE idempotency_key=$1',[key]);
    if(count.rows[0].n!==1) throw new Error('idempotency race created duplicate order rows');
    console.log('PASS: two-session unique-key race, same-payload replay, changed-payload conflict, exactly one row');
  } finally {
    await a.query('DELETE FROM public.orders WHERE idempotency_key=$1',[key]).catch(()=>{});
    await Promise.all([a.end(),b.end()]);
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});

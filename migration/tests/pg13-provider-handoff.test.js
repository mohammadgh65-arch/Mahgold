'use strict';

// Stage 43JR: authenticated admin session authorizes a one-observation handoff.
const { Client } = require('../api-v2/node_modules/pg');
const { randomUUID, randomBytes, createHash } = require('node:crypto');

const cfg = {
  host: process.env.PGHOST || '127.0.0.1',
  port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER || 'mahgold_ci',
  password: process.env.PGPASSWORD || 'mahgold_ci_ephemeral_only',
  database: process.env.PGDATABASE || 'mahgold_ci'
};
const db = () => new Client(cfg);
const sha = value => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('base64url');

async function expectCode(promise, code, label) {
  let caught = false;
  try { await promise; }
  catch (error) { caught = error.code === code; if (!caught) throw error; }
  if (!caught) throw new Error(label + ' did not fail with ' + code);
}
async function scalar(c, sql, params=[]) {
  const r = await c.query(sql,params);
  return r.rows[0].value;
}
async function manual(c, sessionDigest, proofDigest, price, reason) {
  return c.query(
    'SELECT mahgold_private.admin_set_manual_gold18_quote($1,$2,$3::numeric,$4) AS data',
    [sessionDigest,proofDigest,price,reason]
  );
}
async function authorize(c, sessionDigest, proofDigest, reason) {
  return c.query(
    'SELECT mahgold_private.admin_authorize_talasanj_gold18_handoff($1,NULL,$2) AS data',
    [sessionDigest,reason]
  );
}
async function ingest(c, price, observedAt) {
  return c.query(
    'SELECT mahgold_private.ingest_talasanj_gold18_quote($1::numeric,$2::timestamptz,$2::timestamptz) AS data',
    [price,observedAt]
  );
}

async function main() {
  const c=db(); await c.connect();
  const adminId=randomUUID(),productId=randomUUID(),sessionDigest=sha(token());
  const proof={
    manual1:sha(token()),wrongScope:sha(token()),expired:sha(token()),
    handoffExpired:sha(token()),manual2:sha(token()),handoffRollback:sha(token())
  };
  let auditTrigger=false;
  try {
    const existing=await c.query("SELECT count(*)::int AS n FROM public.market_quotes WHERE symbol='gold_18k'");
    if(existing.rows[0].n!==0) throw new Error('handoff test requires clean quote state');
    await c.query("INSERT INTO public.app_users(id,email,role) VALUES($1,$2,'admin')",[adminId,adminId+'@example.test']);
    await c.query('INSERT INTO public.store_admins(user_id) VALUES($1)',[adminId]);
    await c.query(
      "INSERT INTO mahgold_private.auth_sessions(user_id,token_digest,csrf_digest,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')",
      [adminId,sessionDigest,'d'.repeat(64)]
    );
    await c.query(
      "INSERT INTO mahgold_private.admin_step_up(user_id,proof_digest,action_scope,verified_at,expires_at) VALUES " +
      "($1,$2,'market_quotes.write',now(),now()+interval '2 minutes')," +
      "($1,$3,'orders.status',now(),now()+interval '2 minutes')," +
      "($1,$4,'market_quotes.write',now()-interval '2 minutes',now()-interval '1 minute')," +
      "($1,$5,'market_quotes.write',now(),now()+interval '2 minutes')," +
      "($1,$6,'market_quotes.write',now(),now()+interval '2 minutes')," +
      "($1,$7,'market_quotes.write',now(),now()+interval '2 minutes')",
      [adminId,proof.manual1,proof.wrongScope,proof.expired,proof.handoffExpired,proof.manual2,proof.handoffRollback]
    );
    await c.query(`
      INSERT INTO public.products(
        id,name,category,weight_grams,karat,price_toman,pricing_mode,
        markup_percent,is_active,labor_mode,labor_value,
        seller_profit_percent,commission_percent,vat_percent
      ) VALUES($1,'stage43j-handoff-fixture','انگشتر',1.000,18.00,1000,
        'auto',0,true,'fixed',0,0,0,10)
    `,[productId]);

    await c.query('SET ROLE mahgoldi_mahgold_api');
    const manual1=await manual(c,sessionDigest,proof.manual1,'5000000','manual quote before handoff');
    if(manual1.rows[0].data.source!=='manual') throw new Error('initial manual quote failed');

    const firstAt=new Date(Date.now()+500).toISOString();
    await expectCode(ingest(c,'5200000',firstAt),'22023','provider ingest without handoff authorization');
    const handoffInput=await c.query(`
      SELECT length($1)::int AS digest_length,
             ($1 ~ '^[a-f0-9]{64}
    const expiredId=expiredAuth.rows[0].data.authorization_id;
    await c.query('RESET ROLE');
    await c.query(
      'UPDATE mahgold_private.provider_handoff_authorizations SET revoked_at=now() WHERE id=$1',
      [expiredId]
    );
    await c.query(
      "INSERT INTO mahgold_private.provider_handoff_authorizations(" +
      "symbol,quote_id,actor_user_id,step_up_id,reason,created_at,expires_at) " +
      "SELECT 'gold_18k',q.id,$1,s.id,'expired authorization fixture'," +
      "now()-interval '4 minutes',now()-interval '1 second' " +
      "FROM public.market_quotes q CROSS JOIN mahgold_private.admin_step_up s " +
      "WHERE q.symbol='gold_18k' AND s.proof_digest=$2",
      [adminId,proof.expired]
    );
    await c.query('SET ROLE mahgoldi_mahgold_api');
    await expectCode(ingest(c,'5200000',new Date(Date.now()+1000).toISOString()),
      '22023','expired handoff authorization');
    const manual2=await manual(c,sessionDigest,proof.manual2,'5050000','second manual override');
    if(manual2.rows[0].data.source!=='manual') throw new Error('second manual override failed');

    const rollbackAuth=await authorize(c,sessionDigest,proof.handoffRollback,'handoff audit rollback regression');
    const rollbackId=rollbackAuth.rows[0].data.authorization_id;
    await c.query('RESET ROLE');
    await c.query(`
      CREATE OR REPLACE FUNCTION mahgold_private.test_provider_handoff_audit_fail()
      RETURNS trigger LANGUAGE plpgsql AS $handoff_fail$
      BEGIN
        RAISE EXCEPTION 'injected_provider_handoff_audit_failure' USING ERRCODE='23514';
      END;
      $handoff_fail$;
      CREATE TRIGGER test_provider_handoff_audit_fail
      BEFORE INSERT ON mahgold_private.provider_handoff_audit
      FOR EACH ROW EXECUTE FUNCTION mahgold_private.test_provider_handoff_audit_fail();
    `);
    auditTrigger=true;
    // Read snapshots as the Stage owner; the runtime API must not gain private-table read privileges.
    await c.query('RESET ROLE');
    await c.query('SET ROLE mahgoldi_mahgold_stage');
    // Snapshot every state surface that the handoff transaction can mutate.
    const quoteBeforeFailure=await scalar(c,"SELECT price_toman::text AS value FROM public.market_quotes WHERE symbol='gold_18k'");
    const historyBeforeFailure=await scalar(c,"SELECT count(*)::int AS value FROM mahgold_private.market_quote_history WHERE symbol='gold_18k'");
    const batchAuditBeforeFailure=await scalar(c,"SELECT count(*)::int AS value FROM mahgold_private.quote_pricing_batch_audit WHERE symbol='gold_18k'");
    const productBeforeFailure=await scalar(c,'SELECT price_toman::text AS value FROM public.products WHERE id=$1',[productId]);
    const provenanceBeforeFailure=await scalar(c,'SELECT count(*)::int AS value FROM mahgold_private.product_price_provenance WHERE product_id=$1',[productId]);
    await c.query('RESET ROLE');
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const failedAt=new Date(Date.now()+1500).toISOString();
    await expectCode(ingest(c,'5300000',failedAt),'23514','handoff audit rollback');
    await c.query('RESET ROLE');
    await c.query('SET ROLE mahgoldi_mahgold_stage');
    if(await scalar(c,"SELECT price_toman::text AS value FROM public.market_quotes WHERE symbol='gold_18k'")!==quoteBeforeFailure ||
       await scalar(c,'SELECT consumed_at IS NULL AS value FROM mahgold_private.provider_handoff_authorizations WHERE id=$1',[rollbackId])!==true ||
       await scalar(c,'SELECT count(*)::int AS value FROM mahgold_private.provider_handoff_audit')!==0 ||
       await scalar(c,"SELECT count(*)::int AS value FROM mahgold_private.market_quote_history WHERE symbol='gold_18k'")!==historyBeforeFailure ||
       await scalar(c,"SELECT count(*)::int AS value FROM mahgold_private.quote_pricing_batch_audit WHERE symbol='gold_18k'")!==batchAuditBeforeFailure ||
       await scalar(c,'SELECT price_toman::text AS value FROM public.products WHERE id=$1',[productId])!==productBeforeFailure ||
       await scalar(c,'SELECT count(*)::int AS value FROM mahgold_private.product_price_provenance WHERE product_id=$1',[productId])!==provenanceBeforeFailure) {
      throw new Error('failed provider handoff did not roll back quote, authorization, history, product repricing, provenance and audit');
    }
    await c.query('DROP TRIGGER test_provider_handoff_audit_fail ON mahgold_private.provider_handoff_audit');
    await c.query('DROP FUNCTION mahgold_private.test_provider_handoff_audit_fail()');
    auditTrigger=false;

    await c.query('SET ROLE mahgoldi_mahgold_api');
    const successId=rollbackId;
    const acceptedAt=new Date(Date.now()+2000).toISOString();
    const accepted=await ingest(c,'5400000',acceptedAt);
    await c.query('RESET ROLE');
    if(accepted.rows[0].data.source!=='talasanj' || accepted.rows[0].data.is_live!==true) {
      throw new Error('authorized provider handoff did not accept live Talasanj quote');
    }
    const quote=await c.query("SELECT source,is_live,price_toman::text AS price FROM public.market_quotes WHERE symbol='gold_18k'");
    if(quote.rows[0].source!=='talasanj'||quote.rows[0].is_live!==true||quote.rows[0].price!=='5400000.00') {
      throw new Error('current quote does not reflect accepted Talasanj handoff');
    }
    if(await scalar(c,'SELECT price_toman::text AS value FROM public.products WHERE id=$1',[productId])!=='5400000') {
      throw new Error('product was not atomically repriced during handoff');
    }
    const audit=await c.query(
      'SELECT actor_user_id,previous_manual_price_toman::text,accepted_provider_price_toman::text,reason '+
      'FROM mahgold_private.provider_handoff_audit WHERE authorization_id=$1',[successId]
    );
    if(audit.rows.length!==1||audit.rows[0].actor_user_id!==adminId||
       audit.rows[0].previous_manual_price_toman!=='5050000.00'||
       audit.rows[0].accepted_provider_price_toman!=='5400000.00'||
       audit.rows[0].reason!=='handoff audit rollback regression') {
      throw new Error('provider handoff audit record is incomplete: '+JSON.stringify({adminId,rows:audit.rows}));
    }
    if(await scalar(c,'SELECT consumed_at IS NOT NULL AS value FROM mahgold_private.provider_handoff_authorizations WHERE id=$1',[successId])!==true) {
      throw new Error('successful handoff authorization was not consumed');
    }
    const replay=await c.query(
      'SELECT mahgold_private.ingest_talasanj_gold18_quote($1::numeric,$2::timestamptz,$2::timestamptz) AS data',
      ['5400000',acceptedAt]
    );
    if(replay.rows[0].data.duplicate!==true ||
       await scalar(c,'SELECT count(*)::int AS value FROM mahgold_private.provider_handoff_audit')!==1) {
      throw new Error('provider replay repeated handoff side effects');
    }

    console.log('PASS: Stage 43J handoff requires live admin session; expires/revokes stale authorization; accepts one provider observation; atomically reprices and audits; rollback preserves quote, history, product prices, provenance and authorization');
  } finally {
    await c.query('RESET ROLE').catch(()=>{});
    if(auditTrigger) {
      await c.query('DROP TRIGGER IF EXISTS test_provider_handoff_audit_fail ON mahgold_private.provider_handoff_audit').catch(()=>{});
      await c.query('DROP FUNCTION IF EXISTS mahgold_private.test_provider_handoff_audit_fail()').catch(()=>{});
    }
    await c.query('DELETE FROM mahgold_private.provider_handoff_audit WHERE quote_id IN (SELECT id FROM public.market_quotes WHERE symbol=\'gold_18k\')').catch(()=>{});
    await c.query('DELETE FROM mahgold_private.provider_handoff_authorizations WHERE quote_id IN (SELECT id FROM public.market_quotes WHERE symbol=\'gold_18k\')').catch(()=>{});
    await c.query('DELETE FROM mahgold_private.product_price_provenance WHERE product_id=$1',[productId]).catch(()=>{});
    await c.query("DELETE FROM mahgold_private.manual_quote_audit WHERE quote_id IN (SELECT id FROM public.market_quotes WHERE symbol='gold_18k')").catch(()=>{});
    await c.query("DELETE FROM mahgold_private.quote_pricing_batch_audit WHERE symbol='gold_18k'").catch(()=>{});
    await c.query("DELETE FROM mahgold_private.market_quote_history WHERE symbol='gold_18k'").catch(()=>{});
    await c.query("DELETE FROM public.market_quotes WHERE symbol='gold_18k'").catch(()=>{});
    await c.query('DELETE FROM public.products WHERE id=$1',[productId]).catch(()=>{});
    await c.query('DELETE FROM mahgold_private.admin_step_up WHERE user_id=$1',[adminId]).catch(()=>{});
    await c.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=$1',[sessionDigest]).catch(()=>{});
    await c.query('DELETE FROM public.store_admins WHERE user_id=$1',[adminId]).catch(()=>{});
    await c.query('DELETE FROM public.app_users WHERE id=$1',[adminId]).catch(()=>{});
    await c.query('DELETE FROM public.store_settings WHERE id=1').catch(()=>{});
    await c.end();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
) AS digest_valid,
             length($2)::int AS reason_length,
             ($2 ~ '[[:cntrl:]]') AS reason_has_control
    `,[sessionDigest,'expire this handoff authorization']);
    if (handoffInput.rows[0].digest_length!==64 || handoffInput.rows[0].digest_valid!==true ||
        handoffInput.rows[0].reason_length<1 || handoffInput.rows[0].reason_has_control!==false) {
      throw new Error('provider handoff test input failed validation: '+JSON.stringify(handoffInput.rows[0]));
    }
    const expiredAuth=await authorize(c,sessionDigest,proof.handoffExpired,'expire this handoff authorization');
    const expiredId=expiredAuth.rows[0].data.authorization_id;
    await c.query('RESET ROLE');
    await c.query(
      'UPDATE mahgold_private.provider_handoff_authorizations SET revoked_at=now() WHERE id=$1',
      [expiredId]
    );
    await c.query(
      "INSERT INTO mahgold_private.provider_handoff_authorizations(" +
      "symbol,quote_id,actor_user_id,step_up_id,reason,created_at,expires_at) " +
      "SELECT 'gold_18k',q.id,$1,s.id,'expired authorization fixture'," +
      "now()-interval '4 minutes',now()-interval '1 second' " +
      "FROM public.market_quotes q CROSS JOIN mahgold_private.admin_step_up s " +
      "WHERE q.symbol='gold_18k' AND s.proof_digest=$2",
      [adminId,proof.expired]
    );
    await c.query('SET ROLE mahgoldi_mahgold_api');
    await expectCode(ingest(c,'5200000',new Date(Date.now()+1000).toISOString()),
      '22023','expired handoff authorization');
    const manual2=await manual(c,sessionDigest,proof.manual2,'5050000','second manual override');
    if(manual2.rows[0].data.source!=='manual') throw new Error('second manual override failed');

    const rollbackAuth=await authorize(c,sessionDigest,proof.handoffRollback,'handoff audit rollback regression');
    const rollbackId=rollbackAuth.rows[0].data.authorization_id;
    await c.query('RESET ROLE');
    await c.query(`
      CREATE OR REPLACE FUNCTION mahgold_private.test_provider_handoff_audit_fail()
      RETURNS trigger LANGUAGE plpgsql AS $handoff_fail$
      BEGIN
        RAISE EXCEPTION 'injected_provider_handoff_audit_failure' USING ERRCODE='23514';
      END;
      $handoff_fail$;
      CREATE TRIGGER test_provider_handoff_audit_fail
      BEFORE INSERT ON mahgold_private.provider_handoff_audit
      FOR EACH ROW EXECUTE FUNCTION mahgold_private.test_provider_handoff_audit_fail();
    `);
    auditTrigger=true;
    // Read snapshots as the Stage owner; the runtime API must not gain private-table read privileges.
    await c.query('RESET ROLE');
    await c.query('SET ROLE mahgoldi_mahgold_stage');
    // Snapshot every state surface that the handoff transaction can mutate.
    const quoteBeforeFailure=await scalar(c,"SELECT price_toman::text AS value FROM public.market_quotes WHERE symbol='gold_18k'");
    const historyBeforeFailure=await scalar(c,"SELECT count(*)::int AS value FROM mahgold_private.market_quote_history WHERE symbol='gold_18k'");
    const batchAuditBeforeFailure=await scalar(c,"SELECT count(*)::int AS value FROM mahgold_private.quote_pricing_batch_audit WHERE symbol='gold_18k'");
    const productBeforeFailure=await scalar(c,'SELECT price_toman::text AS value FROM public.products WHERE id=$1',[productId]);
    const provenanceBeforeFailure=await scalar(c,'SELECT count(*)::int AS value FROM mahgold_private.product_price_provenance WHERE product_id=$1',[productId]);
    await c.query('RESET ROLE');
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const failedAt=new Date(Date.now()+1500).toISOString();
    await expectCode(ingest(c,'5300000',failedAt),'23514','handoff audit rollback');
    await c.query('RESET ROLE');
    await c.query('SET ROLE mahgoldi_mahgold_stage');
    if(await scalar(c,"SELECT price_toman::text AS value FROM public.market_quotes WHERE symbol='gold_18k'")!==quoteBeforeFailure ||
       await scalar(c,'SELECT consumed_at IS NULL AS value FROM mahgold_private.provider_handoff_authorizations WHERE id=$1',[rollbackId])!==true ||
       await scalar(c,'SELECT count(*)::int AS value FROM mahgold_private.provider_handoff_audit')!==0 ||
       await scalar(c,"SELECT count(*)::int AS value FROM mahgold_private.market_quote_history WHERE symbol='gold_18k'")!==historyBeforeFailure ||
       await scalar(c,"SELECT count(*)::int AS value FROM mahgold_private.quote_pricing_batch_audit WHERE symbol='gold_18k'")!==batchAuditBeforeFailure ||
       await scalar(c,'SELECT price_toman::text AS value FROM public.products WHERE id=$1',[productId])!==productBeforeFailure ||
       await scalar(c,'SELECT count(*)::int AS value FROM mahgold_private.product_price_provenance WHERE product_id=$1',[productId])!==provenanceBeforeFailure) {
      throw new Error('failed provider handoff did not roll back quote, authorization, history, product repricing, provenance and audit');
    }
    await c.query('DROP TRIGGER test_provider_handoff_audit_fail ON mahgold_private.provider_handoff_audit');
    await c.query('DROP FUNCTION mahgold_private.test_provider_handoff_audit_fail()');
    auditTrigger=false;

    await c.query('SET ROLE mahgoldi_mahgold_api');
    const successId=rollbackId;
    const acceptedAt=new Date(Date.now()+2000).toISOString();
    const accepted=await ingest(c,'5400000',acceptedAt);
    await c.query('RESET ROLE');
    if(accepted.rows[0].data.source!=='talasanj' || accepted.rows[0].data.is_live!==true) {
      throw new Error('authorized provider handoff did not accept live Talasanj quote');
    }
    const quote=await c.query("SELECT source,is_live,price_toman::text AS price FROM public.market_quotes WHERE symbol='gold_18k'");
    if(quote.rows[0].source!=='talasanj'||quote.rows[0].is_live!==true||quote.rows[0].price!=='5400000.00') {
      throw new Error('current quote does not reflect accepted Talasanj handoff');
    }
    if(await scalar(c,'SELECT price_toman::text AS value FROM public.products WHERE id=$1',[productId])!=='5400000') {
      throw new Error('product was not atomically repriced during handoff');
    }
    const audit=await c.query(
      'SELECT actor_user_id,previous_manual_price_toman::text,accepted_provider_price_toman::text,reason '+
      'FROM mahgold_private.provider_handoff_audit WHERE authorization_id=$1',[successId]
    );
    if(audit.rows.length!==1||audit.rows[0].actor_user_id!==adminId||
       audit.rows[0].previous_manual_price_toman!=='5050000.00'||
       audit.rows[0].accepted_provider_price_toman!=='5400000.00'||
       audit.rows[0].reason!=='handoff audit rollback regression') {
      throw new Error('provider handoff audit record is incomplete: '+JSON.stringify({adminId,rows:audit.rows}));
    }
    if(await scalar(c,'SELECT consumed_at IS NOT NULL AS value FROM mahgold_private.provider_handoff_authorizations WHERE id=$1',[successId])!==true) {
      throw new Error('successful handoff authorization was not consumed');
    }
    const replay=await c.query(
      'SELECT mahgold_private.ingest_talasanj_gold18_quote($1::numeric,$2::timestamptz,$2::timestamptz) AS data',
      ['5400000',acceptedAt]
    );
    if(replay.rows[0].data.duplicate!==true ||
       await scalar(c,'SELECT count(*)::int AS value FROM mahgold_private.provider_handoff_audit')!==1) {
      throw new Error('provider replay repeated handoff side effects');
    }

    console.log('PASS: Stage 43J handoff requires live admin session; expires/revokes stale authorization; accepts one provider observation; atomically reprices and audits; rollback preserves quote, history, product prices, provenance and authorization');
  } finally {
    await c.query('RESET ROLE').catch(()=>{});
    if(auditTrigger) {
      await c.query('DROP TRIGGER IF EXISTS test_provider_handoff_audit_fail ON mahgold_private.provider_handoff_audit').catch(()=>{});
      await c.query('DROP FUNCTION IF EXISTS mahgold_private.test_provider_handoff_audit_fail()').catch(()=>{});
    }
    await c.query('DELETE FROM mahgold_private.provider_handoff_audit WHERE quote_id IN (SELECT id FROM public.market_quotes WHERE symbol=\'gold_18k\')').catch(()=>{});
    await c.query('DELETE FROM mahgold_private.provider_handoff_authorizations WHERE quote_id IN (SELECT id FROM public.market_quotes WHERE symbol=\'gold_18k\')').catch(()=>{});
    await c.query('DELETE FROM mahgold_private.product_price_provenance WHERE product_id=$1',[productId]).catch(()=>{});
    await c.query("DELETE FROM mahgold_private.manual_quote_audit WHERE quote_id IN (SELECT id FROM public.market_quotes WHERE symbol='gold_18k')").catch(()=>{});
    await c.query("DELETE FROM mahgold_private.quote_pricing_batch_audit WHERE symbol='gold_18k'").catch(()=>{});
    await c.query("DELETE FROM mahgold_private.market_quote_history WHERE symbol='gold_18k'").catch(()=>{});
    await c.query("DELETE FROM public.market_quotes WHERE symbol='gold_18k'").catch(()=>{});
    await c.query('DELETE FROM public.products WHERE id=$1',[productId]).catch(()=>{});
    await c.query('DELETE FROM mahgold_private.admin_step_up WHERE user_id=$1',[adminId]).catch(()=>{});
    await c.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=$1',[sessionDigest]).catch(()=>{});
    await c.query('DELETE FROM public.store_admins WHERE user_id=$1',[adminId]).catch(()=>{});
    await c.query('DELETE FROM public.app_users WHERE id=$1',[adminId]).catch(()=>{});
    await c.query('DELETE FROM public.store_settings WHERE id=1').catch(()=>{});
    await c.end();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});

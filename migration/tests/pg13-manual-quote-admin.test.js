'use strict';

// Stage 43I: manual quote write is scoped to an admin MFA proof and atomically
// reprices eligible products in disposable PostgreSQL 13.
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
async function scalar(client, sql, params = []) {
  const result = await client.query(sql, params);
  return result.rows[0].value;
}
async function setManual(client, sessionDigest, proofDigest, price, reason) {
  return client.query(
    'SELECT mahgold_private.admin_set_manual_gold18_quote($1,$2,$3::numeric,$4) AS data',
    [sessionDigest, proofDigest, price, reason]
  );
}

async function main() {
  const c = db();
  await c.connect();
  const adminId = randomUUID(), productId = randomUUID();
  const sessionDigest = sha(token());
  const proofs = {
    create: sha(token()), update: sha(token()), wrong: sha(token()),
    expired: sha(token()), samePrice: sha(token()), auditFailure: sha(token()), rollback: sha(token())
  };
  let triggerCreated = false, auditTriggerCreated = false;
  try {
    const existing = await c.query("SELECT count(*)::int AS n FROM public.market_quotes WHERE symbol='gold_18k'");
    if (existing.rows[0].n !== 0) throw new Error('manual quote fixture requires clean quote state');

    await c.query("INSERT INTO public.app_users(id,email,role) VALUES($1,$2,'admin')",
      [adminId, adminId + '@example.test']);
    await c.query('INSERT INTO public.store_admins(user_id) VALUES($1)', [adminId]);
    await c.query(
      "INSERT INTO mahgold_private.auth_sessions(user_id,token_digest,csrf_digest,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')",
      [adminId, sessionDigest, 'b'.repeat(64)]
    );
    await c.query(
      "INSERT INTO mahgold_private.admin_step_up(user_id,proof_digest,action_scope,verified_at,expires_at) VALUES " +
      "($1,$2,'market_quotes.write',now(),now()+interval '2 minutes')," +
      "($1,$3,'market_quotes.write',now(),now()+interval '2 minutes')," +
      "($1,$4,'orders.status',now(),now()+interval '2 minutes')," +
      "($1,$5,'market_quotes.write',now()-interval '2 minutes',now()-interval '1 minute')," +
      "($1,$6,'market_quotes.write',now(),now()+interval '2 minutes')," +
      "($1,$7,'market_quotes.write',now(),now()+interval '2 minutes')," +
      "($1,$8,'market_quotes.write',now(),now()+interval '2 minutes')",
      [adminId, proofs.create, proofs.update, proofs.wrong, proofs.expired, proofs.rollback, proofs.samePrice, proofs.auditFailure]
    );
    await c.query(`
      INSERT INTO public.products(
        id,name,category,weight_grams,karat,price_toman,pricing_mode,
        markup_percent,is_active,labor_mode,labor_value,
        seller_profit_percent,commission_percent,vat_percent
      ) VALUES($1,'stage43i-manual-quote-fixture','انگشتر',1.000,18.00,1000,
        'auto',0,true,'fixed',0,0,0,10)
    `, [productId]);

    await c.query('SET ROLE mahgoldi_mahgold_api');
    const created = await setManual(c, sessionDigest, proofs.create, '5000000', 'initial manual quote');
    await c.query('RESET ROLE');
    const createdData = created.rows[0].data;
    if (createdData.action !== 'created' || createdData.source !== 'manual' ||
        createdData.is_live !== false || String(createdData.price_toman) !== '5000000' ||
        createdData.eligible_products !== 1 || createdData.repriced_products !== 1) {
      throw new Error('manual quote create result mismatch: ' + JSON.stringify(createdData));
    }
    if (await scalar(c, 'SELECT price_toman::text AS value FROM public.products WHERE id=$1', [productId]) !== '5000000') {
      throw new Error('manual quote did not reprice product');
    }
    if (await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.manual_quote_audit') !== 1 ||
        await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.product_price_provenance WHERE product_id=$1', [productId]) !== 1 ||
        await scalar(c, "SELECT count(*)::int AS value FROM mahgold_private.market_quote_history WHERE source='manual'") !== 1) {
      throw new Error('manual history/audit/provenance rows are incomplete');
    }

    await c.query('SET ROLE mahgoldi_mahgold_api');
    await expectCode(setManual(c, sessionDigest, proofs.wrong, '5100000', 'wrong scope'), '42501', 'wrong-scope proof');
    await expectCode(setManual(c, sessionDigest, proofs.create, '5100000', 'replay'), '42501', 'replayed proof');
    await expectCode(setManual(c, sessionDigest, proofs.expired, '5100000', 'expired'), '42501', 'expired proof');
    await expectCode(setManual(c, sessionDigest, proofs.update, '5100000.50', 'fractional'), '22023', 'fractional quote');
    await expectCode(setManual(c, sessionDigest, proofs.update, '9007199254740992', 'too large'), '22023', 'quote above safe integer');
    await c.query('RESET ROLE');

    const providerAt = new Date(Date.now() - 1000).toISOString();
    await c.query('SET ROLE mahgoldi_mahgold_api');
    await expectCode(
      c.query('SELECT mahgold_private.ingest_talasanj_gold18_quote($1::numeric,$2::timestamptz,$2::timestamptz)',
        ['5200000', providerAt]),
      '22023', 'provider overwrite of manual quote'
    );
    await c.query('RESET ROLE');

    await c.query('SET ROLE mahgoldi_mahgold_api');
    const updated = await setManual(c, sessionDigest, proofs.update, '5100000', 'approved manual update');
    await c.query('RESET ROLE');
    if (updated.rows[0].data.action !== 'updated' ||
        String(updated.rows[0].data.price_toman) !== '5100000' ||
        updated.rows[0].data.repriced_products !== 1) {
      throw new Error('manual quote update result mismatch');
    }
    const audit = await c.query(
      'SELECT previous_source,previous_price_toman::text,new_price_toman::text,reason ' +
      'FROM mahgold_private.manual_quote_audit ORDER BY id'
    );
    if (audit.rows.length !== 2 || audit.rows[1].previous_source !== 'manual' ||
        audit.rows[1].previous_price_toman !== '5000000.00' ||
        audit.rows[1].new_price_toman !== '5100000.00' ||
        audit.rows[1].reason !== 'approved manual update') {
      throw new Error('manual quote audit mismatch');
    }

    // An unchanged manual price is still an explicit operator action:
    // preserve its history/audit, but do not rewrite the product or provenance.
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const same = await setManual(c, sessionDigest, proofs.samePrice, '5100000', 'confirm current manual quote');
    await c.query('RESET ROLE');
    if (same.rows[0].data.action !== 'updated' ||
        same.rows[0].data.repriced_products !== 0 ||
        await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.manual_quote_audit') !== 3 ||
        await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.product_price_provenance WHERE product_id=$1', [productId]) !== 2) {
      throw new Error('same-price manual update did not preserve audit/no-op pricing semantics');
    }

    // Failure in the final operator-audit insert must roll back the quote,
    // history, any repricing, and consumption of the one-use MFA proof.
    await c.query(`
      CREATE OR REPLACE FUNCTION mahgold_private.test_manual_quote_audit_fail()
      RETURNS trigger LANGUAGE plpgsql AS $manual_audit_fail$
      BEGIN
        RAISE EXCEPTION 'injected_manual_quote_audit_failure' USING ERRCODE='23514';
      END;
      $manual_audit_fail$;
      CREATE TRIGGER test_manual_quote_audit_fail
      BEFORE INSERT ON mahgold_private.manual_quote_audit
      FOR EACH ROW EXECUTE FUNCTION mahgold_private.test_manual_quote_audit_fail();
    `);
    auditTriggerCreated = true;
    const historyBeforeAuditFail = await scalar(c, "SELECT count(*)::int AS value FROM mahgold_private.market_quote_history WHERE source='manual'");
    const auditBeforeAuditFail = await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.manual_quote_audit');
    const provenanceBeforeAuditFail = await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.product_price_provenance WHERE product_id=$1', [productId]);
    await c.query('SET ROLE mahgoldi_mahgold_api');
    await expectCode(setManual(c, sessionDigest, proofs.auditFailure, '5200000', 'audit rollback test'),
      '23514', 'manual quote audit failure rollback');
    await c.query('RESET ROLE');
    if (await scalar(c, "SELECT price_toman::text AS value FROM public.market_quotes WHERE symbol='gold_18k'") !== '5100000.00' ||
        await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.market_quote_history WHERE source=\'manual\'') !== historyBeforeAuditFail ||
        await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.manual_quote_audit') !== auditBeforeAuditFail ||
        await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.product_price_provenance WHERE product_id=$1', [productId]) !== provenanceBeforeAuditFail) {
      throw new Error('manual quote audit failure did not roll back all writes');
    }
    const auditFailureProof = await c.query('SELECT consumed_at FROM mahgold_private.admin_step_up WHERE proof_digest=$1', [proofs.auditFailure]);
    if (auditFailureProof.rows[0].consumed_at !== null) throw new Error('audit failure consumed MFA proof');
    await c.query('DROP TRIGGER test_manual_quote_audit_fail ON mahgold_private.manual_quote_audit');
    await c.query('DROP FUNCTION mahgold_private.test_manual_quote_audit_fail()');
    auditTriggerCreated = false;

    await c.query(`
      CREATE OR REPLACE FUNCTION mahgold_private.test_manual_quote_product_fail()
      RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'injected_manual_quote_product_failure' USING ERRCODE='23514';
      END;
      $$;
      CREATE TRIGGER test_manual_quote_product_fail
      BEFORE UPDATE OF price_toman ON public.products
      FOR EACH ROW EXECUTE FUNCTION mahgold_private.test_manual_quote_product_fail();
    `);
    triggerCreated = true;
    const historyBefore = await scalar(c, "SELECT count(*)::int AS value FROM mahgold_private.market_quote_history WHERE source='manual'");
    const auditBefore = await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.manual_quote_audit');
    const provenanceBefore = await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.product_price_provenance WHERE product_id=$1', [productId]);
    await c.query('SET ROLE mahgoldi_mahgold_api');
    await expectCode(setManual(c, sessionDigest, proofs.rollback, '5200000', 'rollback test'),
      '23514', 'manual quote atomic rollback');
    await c.query('RESET ROLE');

    if (await scalar(c, "SELECT price_toman::text AS value FROM public.market_quotes WHERE symbol='gold_18k'") !== '5100000.00' ||
        await scalar(c, 'SELECT price_toman::text AS value FROM public.products WHERE id=$1', [productId]) !== '5100000' ||
        await scalar(c, "SELECT count(*)::int AS value FROM mahgold_private.market_quote_history WHERE source='manual'") !== historyBefore ||
        await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.manual_quote_audit') !== auditBefore ||
        await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.product_price_provenance WHERE product_id=$1', [productId]) !== provenanceBefore) {
      throw new Error('manual quote failure did not roll back all writes');
    }
    const proofState = await c.query('SELECT consumed_at FROM mahgold_private.admin_step_up WHERE proof_digest=$1', [proofs.rollback]);
    if (proofState.rows[0].consumed_at !== null) throw new Error('failed transaction consumed MFA proof');

    console.log('PASS: Stage 43I manual quote create/update, scoped one-use MFA, exact safe-integer input, history, audit, atomic repricing, provider handoff guard and rollback');
  } finally {
    await c.query('RESET ROLE').catch(() => {});
    if (auditTriggerCreated) {
      await c.query('DROP TRIGGER IF EXISTS test_manual_quote_audit_fail ON mahgold_private.manual_quote_audit').catch(() => {});
      await c.query('DROP FUNCTION IF EXISTS mahgold_private.test_manual_quote_audit_fail()').catch(() => {});
    }
    if (triggerCreated) {
      await c.query('DROP TRIGGER IF EXISTS test_manual_quote_product_fail ON public.products').catch(() => {});
      await c.query('DROP FUNCTION IF EXISTS mahgold_private.test_manual_quote_product_fail()').catch(() => {});
    }
    await c.query('DELETE FROM mahgold_private.product_price_provenance WHERE product_id=$1', [productId]).catch(() => {});
    await c.query("DELETE FROM mahgold_private.manual_quote_audit WHERE quote_id IN (SELECT id FROM public.market_quotes WHERE symbol='gold_18k')").catch(() => {});
    await c.query("DELETE FROM mahgold_private.market_quote_history WHERE symbol='gold_18k'").catch(() => {});
    await c.query("DELETE FROM public.market_quotes WHERE symbol='gold_18k'").catch(() => {});
    await c.query('DELETE FROM public.products WHERE id=$1', [productId]).catch(() => {});
    await c.query('DELETE FROM mahgold_private.admin_step_up WHERE user_id=$1', [adminId]).catch(() => {});
    await c.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=$1', [sessionDigest]).catch(() => {});
    await c.query('DELETE FROM public.store_admins WHERE user_id=$1', [adminId]).catch(() => {});
    await c.query('DELETE FROM public.app_users WHERE id=$1', [adminId]).catch(() => {});
    await c.query('DELETE FROM public.store_settings WHERE id=1').catch(() => {});
    await c.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

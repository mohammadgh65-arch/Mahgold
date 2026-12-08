'use strict';

// Stage 43C security boundary: the runtime API role may read market quotes and
// execute the approved SECURITY DEFINER mutation functions, but cannot mutate
// market_quotes or call the internal repricing helper directly.
const { Client } = require('../api-v2/node_modules/pg');

const cfg = {
  host: process.env.PGHOST || '127.0.0.1',
  port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER || 'mahgold_ci',
  password: process.env.PGPASSWORD || 'mahgold_ci_ephemeral_only',
  database: process.env.PGDATABASE || 'mahgold_ci'
};

async function expectDenied(client, sql, label) {
  await client.query('SAVEPOINT privilege_probe');
  try {
    await client.query(sql);
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT privilege_probe');
    await client.query('RELEASE SAVEPOINT privilege_probe');
    if (error.code !== '42501') {
      throw new Error(label + ' failed for an unexpected reason: ' + error.code + ' ' + error.message);
    }
    return;
  }
  await client.query('ROLLBACK TO SAVEPOINT privilege_probe');
  await client.query('RELEASE SAVEPOINT privilege_probe');
  throw new Error(label + ' unexpectedly succeeded for the runtime API role');
}

async function main() {
  const c = new Client(cfg);
  await c.connect();
  try {
    const acl = await c.query(`
      SELECT
        has_table_privilege('mahgoldi_mahgold_api','public.market_quotes','SELECT') AS can_select,
        has_table_privilege('mahgoldi_mahgold_api','public.market_quotes','INSERT') AS can_insert,
        has_table_privilege('mahgoldi_mahgold_api','public.market_quotes','UPDATE') AS can_update,
        has_table_privilege('mahgoldi_mahgold_api','public.market_quotes','DELETE') AS can_delete,
        has_function_privilege(
          'mahgoldi_mahgold_api',
          'mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamp with time zone,timestamp with time zone)',
          'EXECUTE'
        ) AS can_ingest_provider,
        has_function_privilege(
          'mahgoldi_mahgold_api',
          'mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)',
          'EXECUTE'
        ) AS can_set_manual,
        has_function_privilege(
          'mahgoldi_mahgold_api',
          'mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)',
          'EXECUTE'
        ) AS can_authorize_handoff,
        has_function_privilege(
          'mahgoldi_mahgold_api',
          'mahgold_private.reprice_products_for_quote(bigint,bigint)',
          'EXECUTE'
        ) AS can_call_internal_repricer
    `);
    const a = acl.rows[0];
    if (!a.can_select || a.can_insert || a.can_update || a.can_delete) {
      throw new Error('market_quotes ACL mismatch: ' + JSON.stringify(a));
    }
    if (!a.can_ingest_provider || !a.can_set_manual || !a.can_authorize_handoff ||
        a.can_call_internal_repricer) {
      throw new Error('quote function EXECUTE ACL mismatch: ' + JSON.stringify(a));
    }

    const membership = await c.query(`
      SELECT pg_has_role('mahgoldi_mahgold_api','mahgoldi_mahgold_stage','MEMBER') AS inherits_owner
    `);
    if (membership.rows[0].inherits_owner) {
      throw new Error('runtime API role inherits the migration owner role');
    }

    await c.query('BEGIN');
    await c.query('SET LOCAL ROLE mahgoldi_mahgold_api');
    await expectDenied(c,
      "UPDATE public.market_quotes SET source='manual' WHERE false",
      'direct quote UPDATE');
    await expectDenied(c,
      "INSERT INTO public.market_quotes(symbol,title,price_toman,source,observed_at,is_live) " +
      "VALUES('acl_probe','ACL probe',1,'manual',now(),false)",
      'direct quote INSERT');
    await expectDenied(c,
      "DELETE FROM public.market_quotes WHERE false",
      'direct quote DELETE');
    await c.query('ROLLBACK');

    console.log('PASS: runtime API can SELECT quotes and execute only approved quote mutation functions; direct INSERT/UPDATE/DELETE and internal repricer execution are denied');
  } finally {
    await c.end();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

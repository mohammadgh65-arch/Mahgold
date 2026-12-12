'use strict';

// Stage 41 integration test: session-authenticated product mutations under the restricted API role.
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

async function save(client, sessionDigest, proofDigest, productId, payload) {
  return client.query(
    'SELECT mahgold_private.admin_save_product($1,$2,$3::uuid,$4::jsonb) AS data',
    [sessionDigest, proofDigest, productId, JSON.stringify(payload)]
  );
}

async function main() {
  const c = db();
  await c.connect();
  const adminId = randomUUID();
  const customerId = randomUUID();
  const rawSession = token();
  const sessionDigest = sha(rawSession);
  const proofCreate = token(), proofUpdate = token(), proofWrongScope = token(), proofMaxSafe = token();
  const proofCreateDigest = sha(proofCreate), proofUpdateDigest = sha(proofUpdate);
  const proofWrongScopeDigest = sha(proofWrongScope), proofMaxSafeDigest = sha(proofMaxSafe);
  let productId = null;
  const payload = {
    name: 'Stage 41 integration ring',
    category: 'انگشتر',
    description: 'PostgreSQL 13 test fixture',
    weight_grams: 1.25,
    karat: 18,
    price_toman: 12500000,
    stock: 0,
    is_active: true,
    pricing_mode: 'manual',
    attributes: { stone: 'zircon', size: '54' }
  };
  try {
    await c.query(
      "INSERT INTO public.app_users(id,email,role) VALUES($1,$2,'admin'),($3,$4,'customer')",
      [adminId, adminId + '@example.test', customerId, customerId + '@example.test']
    );
    await c.query('INSERT INTO public.store_admins(user_id) VALUES($1)', [adminId]);
    await c.query(
      "INSERT INTO mahgold_private.auth_sessions(user_id,token_digest,csrf_digest,expires_at) " +
      "VALUES($1,$2,$3,now()+interval '1 hour')",
      [adminId, sessionDigest, 'a'.repeat(64)]
    );
    await c.query(
      "INSERT INTO mahgold_private.admin_step_up(user_id,proof_digest,action_scope,expires_at) VALUES " +
      "($1,$2,'product.catalog',now()+interval '2 minutes')," +
      "($1,$3,'product.catalog',now()+interval '2 minutes')," +
      "($1,$4,'orders.status',now()+interval '2 minutes')," +
      "($1,$5,'product.catalog',now()+interval '2 minutes')",
      [adminId, proofCreateDigest, proofUpdateDigest, proofWrongScopeDigest, proofMaxSafeDigest]
    );

    await c.query('SET ROLE mahgoldi_mahgold_api');
    await expectCode(
      save(c, sessionDigest, null, null, { ...payload, name: 'Rejected nonzero initial stock', stock: 2 }),
      '55000', 'new product nonzero stock must use inventory ledger'
    );
    const created = await save(c, sessionDigest, proofCreateDigest, null, payload);
    productId = created.rows[0].data.product_id;
    if (created.rows[0].data.action !== 'created') throw new Error('product create action mismatch');
    await c.query('RESET ROLE');

    let q = await c.query('SELECT name,price_toman,stock,pricing_mode FROM public.products WHERE id=$1', [productId]);
    if (q.rowCount !== 1 || q.rows[0].price_toman !== '12500000' ||
        q.rows[0].stock !== 0 || q.rows[0].pricing_mode !== 'manual') {
      throw new Error('created product fields mismatch');
    }

    const updatedPayload = { ...payload, name: 'Stage 41 updated ring', price_toman: 13000000, stock: 0 };
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const updated = await save(c, sessionDigest, proofUpdateDigest, productId, updatedPayload);
    await expectCode(
      save(c, sessionDigest, null, productId, { ...updatedPayload, stock: 1 }),
      '55000', 'product stock change must use inventory ledger'
    );
    await c.query('RESET ROLE');
    if (updated.rows[0].data.action !== 'updated') throw new Error('product update action mismatch');

    await c.query('SET ROLE mahgoldi_mahgold_api');
    const sessionOnly = await save(c, sessionDigest, null, productId,
      { ...updatedPayload, name: 'Session-only product edit', price_toman: 13100000 });
    await c.query('RESET ROLE');
    if (sessionOnly.rows[0].data.action !== 'updated') throw new Error('session-only product edit failed');

    q = await c.query(
      'SELECT count(*)::int AS count FROM mahgold_private.product_admin_audit WHERE product_id=$1',
      [productId]
    );
    if (q.rows[0].count !== 3) throw new Error('product audit did not record all session mutations');
    q = await c.query(
      'SELECT consumed_at FROM mahgold_private.admin_step_up WHERE proof_digest=ANY($1::text[])',
      [[proofCreateDigest, proofUpdateDigest]]
    );
    if (q.rows.length !== 2 || q.rows.some(row => row.consumed_at === null)) {
      throw new Error('successful product mutations did not consume MFA proofs');
    }

    await expectCode(
      save(c, sessionDigest, proofWrongScopeDigest, productId, updatedPayload),
      '42501', 'wrong-scope MFA proof'
    );
    await expectCode(
      save(c, sessionDigest, proofCreateDigest, productId, updatedPayload),
      '42501', 'replayed MFA proof'
    );

    // The highest safe JavaScript integer remains a valid manual price.
    const maxSafePayload = { ...payload, price_toman: Number.MAX_SAFE_INTEGER };
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const maxSafeSaved = await save(c, sessionDigest, proofMaxSafeDigest, productId, maxSafePayload);
    await c.query('RESET ROLE');
    if (String(maxSafeSaved.rows[0].data.price_toman) !== '9007199254740991') {
      throw new Error('maximum safe integer manual price was not preserved');
    }
    const storedMaxSafe = await c.query(
      'SELECT price_toman::text AS value FROM public.products WHERE id=$1', [productId]
    );
    if (storedMaxSafe.rows[0].value !== '9007199254740991') {
      throw new Error('maximum safe integer price differs in PostgreSQL');
    }

    // One above the JavaScript safe-integer ceiling is rejected in SQL, even
    // when the SECURITY DEFINER function is invoked directly under the API role.
    await c.query('SET ROLE mahgoldi_mahgold_api');
    await expectCode(
      save(c, sessionDigest, proofWrongScopeDigest, productId,
        { ...payload, price_toman: 9007199254740992 }),
      '22023', 'manual product price above JavaScript safe integer'
    );
    await c.query('RESET ROLE');

    // Database function independently enforces the same plain-decimal scales
    // and the stricter application weight ceiling as the HTTP API.
    await c.query('SET ROLE mahgoldi_mahgold_api');
    await expectCode(
      save(c, sessionDigest, proofWrongScopeDigest, productId, { ...payload, weight_grams: 1.2345 }),
      '22023', 'weight with excess fractional scale'
    );
    await expectCode(
      save(c, sessionDigest, proofWrongScopeDigest, productId, { ...payload, weight_grams: 999999999.001 }),
      '22023', 'weight above the application ceiling'
    );
    await expectCode(
      save(c, sessionDigest, proofWrongScopeDigest, productId, { ...payload, karat: 18.001 }),
      '22023', 'karat with excess fractional scale'
    );
    await c.query('RESET ROLE');

    const autoPayload = { ...payload, pricing_mode: 'auto' };
    await expectCode(
      save(c, sessionDigest, proofWrongScopeDigest, productId, autoPayload),
      '22023', 'automatic pricing while source parity is not certified'
    );

    // Product writes must obey the same four-category catalog boundary as
    // category administration and public catalog reads.
    const rejectedHistoricalCategories = [
      'طلای زینتی','گوشواره','آویز و پلاک','زنجیر','پابند',
      'سرویس طلا','سایر زیورآلات','نیم ست'
    ];
    for (const category of rejectedHistoricalCategories) {
      await expectCode(
        save(c, sessionDigest, proofWrongScopeDigest, productId, { ...payload, category }),
        '22023', 'historical-only product category must be rejected: ' + category
      );
    }

    await c.query('SET ROLE mahgoldi_mahgold_api');
    let directDenied = false;
    try { await c.query('UPDATE public.products SET price_toman=1 WHERE id=$1', [productId]); }
    catch (error) { directDenied = error.code === '42501'; }
    if (!directDenied) throw new Error('mahgoldi_mahgold_api unexpectedly has direct product UPDATE');
    await c.query('RESET ROLE');

    console.log('PASS: Stage 41 product create/update through SECURITY DEFINER under mahgoldi_mahgold_api; jewelry-only/manual pricing guard; optional legacy proof compatibility; session-only edit; audit trail; direct product DML denied');
  } finally {
    await c.query('RESET ROLE').catch(() => {});
    if (productId) {
      await c.query('DELETE FROM mahgold_private.product_admin_audit WHERE product_id=$1', [productId]).catch(() => {});
      await c.query('DELETE FROM public.products WHERE id=$1', [productId]).catch(() => {});
    }
    await c.query('DELETE FROM mahgold_private.admin_step_up WHERE user_id=$1', [adminId]).catch(() => {});
    await c.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=$1', [sessionDigest]).catch(() => {});
    await c.query('DELETE FROM public.store_admins WHERE user_id=$1', [adminId]).catch(() => {});
    await c.query('DELETE FROM public.app_users WHERE id=ANY($1::uuid[])', [[adminId, customerId]]).catch(() => {});
    await c.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

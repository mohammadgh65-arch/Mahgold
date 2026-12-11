'use strict';

// Stage 42A PostgreSQL 13 integration: category administration and privilege boundaries.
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
async function save(c, sessionDigest, proofDigest, categoryId, payload) {
  return c.query(
    'SELECT mahgold_private.admin_save_category($1,$2,$3::uuid,$4::jsonb) AS data',
    [sessionDigest, proofDigest, categoryId, JSON.stringify(payload)]
  );
}

async function main() {
  const c = db();
  await c.connect();
  const adminId = randomUUID(), customerId = randomUUID();
  const sessionDigest = sha(token());
  const proofCreate = sha(token()), proofUpdate = sha(token());
  const proofRename = sha(token()), proofDeactivate = sha(token()), proofReplay = sha(token());
  const categoryName = 'انگشتر';
  const slug = 'rings';
  let categoryId;
  const payload = {
    name: categoryName, slug, description: 'CI decorative category',
    icon: 'ring', sort_order: 10, is_active: true
  };
  try {
    await c.query(
      "INSERT INTO public.app_users(id,email,role) VALUES($1,$2,'admin'),($3,$4,'customer')",
      [adminId, adminId + '@example.test', customerId, customerId + '@example.test']
    );
    await c.query('INSERT INTO public.store_admins(user_id) VALUES($1)', [adminId]);
    await c.query(
      "INSERT INTO mahgold_private.auth_sessions(user_id,token_digest,csrf_digest,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')",
      [adminId, sessionDigest, 'a'.repeat(64)]
    );
    await c.query(
      "INSERT INTO mahgold_private.admin_step_up(user_id,proof_digest,action_scope,expires_at) VALUES " +
      "($1,$2,'category.catalog',now()+interval '2 minutes')," +
      "($1,$3,'category.catalog',now()+interval '2 minutes')," +
      "($1,$4,'category.catalog',now()+interval '2 minutes')," +
      "($1,$5,'category.catalog',now()+interval '2 minutes')," +
      "($1,$6,'category.catalog',now()+interval '2 minutes')",
      [adminId, proofCreate, proofUpdate, proofRename, proofDeactivate, proofReplay]
    );

    await c.query('SET ROLE mahgoldi_mahgold_api');
    const created = await save(c, sessionDigest, proofCreate, null, payload);
    categoryId = created.rows[0].data.category_id;
    if (created.rows[0].data.action !== 'created') throw new Error('category create action mismatch');
    await c.query('RESET ROLE');

    // The SQL function is directly executable by the runtime role, so it must
    // enforce the canonical name-to-slug mapping even when Express is bypassed.
    await c.query('SET ROLE mahgoldi_mahgold_api');
    await expectCode(save(c, sessionDigest, proofReplay, null, {
      ...payload, slug: 'ring-products'
    }), '22023', 'category name must use its canonical slug');
    await c.query('RESET ROLE');

    // Historical repricing categories are internal-only; admin catalog writes
    // must accept exactly the four owner-approved storefront categories.
    const rejectedHistoricalCategories = [
      'طلای زینتی','گوشواره','آویز و پلاک','زنجیر','پابند',
      'سرویس طلا','سایر زیورآلات','نیم ست'
    ];
    await c.query('SET ROLE mahgoldi_mahgold_api');
    for (const name of rejectedHistoricalCategories) {
      await expectCode(save(c, sessionDigest, proofReplay, null, {
        name, slug: 'rejected-' + randomUUID().replace(/-/g, ''),
        description: 'must not enter public/admin catalog', icon: 'jewelry',
        sort_order: 99, is_active: true
      }), '22023', 'historical category must remain internal: ' + name);
    }
    await c.query('RESET ROLE');

    const updatedPayload = { ...payload, description: 'Updated description', sort_order: 20 };
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const updated = await save(c, sessionDigest, proofUpdate, categoryId, updatedPayload);
    await c.query('RESET ROLE');
    if (updated.rows[0].data.action !== 'updated') throw new Error('category update action mismatch');

    await c.query(
      "INSERT INTO public.products(name,category,description,weight_grams,karat,price_toman,pricing_mode,stock) " +
      "VALUES('category reference fixture',$1,'fixture',1,18,1,'manual',1)",
      [categoryName]
    );
    const renamePayload = { ...updatedPayload, name: 'گردنبند', slug: 'necklaces' };
    await expectCode(save(c, sessionDigest, proofRename, categoryId, renamePayload), '23514',
      'category rename while products reference old category');

    const deactivatedPayload = { ...updatedPayload, is_active: false };
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const deactivated = await save(c, sessionDigest, proofDeactivate, categoryId, deactivatedPayload);
    await c.query('RESET ROLE');
    if (deactivated.rows[0].data.is_active !== false) throw new Error('category soft deactivation failed');

    await expectCode(save(c, sessionDigest, proofDeactivate, categoryId, deactivatedPayload), '42501',
      'replayed category proof');

    await c.query('SET ROLE mahgoldi_mahgold_api');
    const sessionOnly = await save(c, sessionDigest, null, categoryId, deactivatedPayload);
    await c.query('RESET ROLE');
    if (sessionOnly.rows[0].data.action !== 'updated') throw new Error('session-only category edit failed');

    const audit = await c.query(
      'SELECT count(*)::int AS count FROM mahgold_private.category_admin_audit WHERE category_id=$1',
      [categoryId]
    );
    if (audit.rows[0].count !== 4) throw new Error('category audit did not record all mutations');

    await c.query('SET ROLE mahgoldi_mahgold_api');
    let directDenied = false;
    try { await c.query('UPDATE public.categories SET is_active=true WHERE id=$1', [categoryId]); }
    catch (error) { directDenied = error.code === '42501'; }
    if (!directDenied) throw new Error('mahgoldi_mahgold_api unexpectedly has direct category UPDATE');
    await c.query('RESET ROLE');

    console.log('PASS: Stage 42A category create/update/soft-deactivate, jewelry allow-list, product reference rename guard, session-only mutation, optional legacy proof replay, audit trail and direct DML denial');
  } finally {
    await c.query('RESET ROLE').catch(() => {});
    if (categoryId) {
      await c.query('DELETE FROM mahgold_private.category_admin_audit WHERE category_id=$1', [categoryId]).catch(() => {});
      await c.query('DELETE FROM public.products WHERE name=$1', ['category reference fixture']).catch(() => {});
      await c.query('DELETE FROM public.categories WHERE id=$1', [categoryId]).catch(() => {});
    }
    await c.query('DELETE FROM mahgold_private.admin_step_up WHERE user_id=$1', [adminId]).catch(() => {});
    await c.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=$1', [sessionDigest]).catch(() => {});
    await c.query('DELETE FROM public.store_admins WHERE user_id=$1', [adminId]).catch(() => {});
    await c.query('DELETE FROM public.app_users WHERE id=ANY($1::uuid[])', [[adminId, customerId]]).catch(() => {});
    await c.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

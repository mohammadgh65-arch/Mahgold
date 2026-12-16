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
  const categoryName = 'دسته آزمایشی';
  const slug = 'ci-category-' + randomUUID().replace(/-/g, '');
  let productId;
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

    // SECURITY DEFINER independently validates custom slugs.
    await c.query('SET ROLE mahgoldi_mahgold_api');
    await expectCode(save(c, sessionDigest, proofReplay, null, {...payload, slug:'Invalid Slug!'}), '22023', 'invalid category slug');
    await c.query('RESET ROLE');
    // Manager-created categories must be assignable to products.
    const productPayload={name:'CI custom-category product',category:categoryName,description:'fixture',weight_grams:1.25,karat:18,price_toman:12500000,stock:0,is_active:true,pricing_mode:'manual'};
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const product=await c.query('SELECT mahgold_private.admin_save_product($1,NULL,NULL,$2::jsonb) AS data',[sessionDigest,JSON.stringify(productPayload)]);
    productId=product.rows[0].data.product_id;
    await c.query('RESET ROLE');

    const updatedPayload = { ...payload, description: 'Updated description', sort_order: 20 };
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const updated = await save(c, sessionDigest, proofUpdate, categoryId, updatedPayload);
    await c.query('RESET ROLE');
    if (updated.rows[0].data.action !== 'updated') throw new Error('category update action mismatch');

    // The custom-category product above makes the category name immutable.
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

    console.log('PASS: Stage 42A category create/update/soft-deactivate, custom slug validation and product assignment, rename guard, session-only mutation, audit trail and direct DML denial');
  } finally {
    await c.query('RESET ROLE').catch(() => {});
    if (categoryId) {
      await c.query('DELETE FROM mahgold_private.category_admin_audit WHERE category_id=$1', [categoryId]).catch(() => {});
      if(productId){await c.query('DELETE FROM mahgold_private.product_admin_audit WHERE product_id=$1',[productId]).catch(()=>{});await c.query('DELETE FROM public.products WHERE id=$1',[productId]).catch(()=>{});}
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

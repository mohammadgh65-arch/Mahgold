'use strict';
// Stage 45D PostgreSQL 13 integration: public media lookup is audit-backed and least-privilege.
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
async function main() {
  const c = db(); await c.connect();
  const adminId = randomUUID(), productId = randomUUID(), sessionDigest = sha(randomBytes(32));
  const activeCategoryId = randomUUID(), inactiveCategoryId = randomUUID();
  const objectKey = randomUUID() + '.webp', unlinkedKey = randomUUID() + '.webp';
  const categoryKey = randomUUID() + '.webp', inactiveCategoryKey = randomUUID() + '.webp';
  try {
    await c.query("INSERT INTO public.app_users(id,email,role) VALUES($1,$2,'admin')", [adminId, adminId + '@example.test']);
    await c.query('INSERT INTO public.store_admins(user_id) VALUES($1)', [adminId]);
    await c.query("INSERT INTO mahgold_private.auth_sessions(user_id,token_digest,csrf_digest,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')", [adminId, sessionDigest, 'd'.repeat(64)]);
    await c.query('SELECT mahgold_private.record_media_upload($1,$2,$3,$4,$5,$6)', [sessionDigest, objectKey, 'image/webp', 24, 24, 321]);
    await c.query('SELECT mahgold_private.record_media_upload($1,$2,$3,$4,$5,$6)', [sessionDigest, unlinkedKey, 'image/webp', 24, 24, 321]);
    await c.query('SELECT mahgold_private.record_media_upload($1,$2,$3,$4,$5,$6)', [sessionDigest, categoryKey, 'image/webp', 24, 24, 321]);
    await c.query('SELECT mahgold_private.record_media_upload($1,$2,$3,$4,$5,$6)', [sessionDigest, inactiveCategoryKey, 'image/webp', 24, 24, 321]);
    await c.query(
      'INSERT INTO public.categories(id,name,slug,description,icon,sort_order,is_active) VALUES($1,$2,$3,$4,$5,1,true)',
      [activeCategoryId, 'CI active media category ' + activeCategoryId.slice(0,8), activeCategoryId.replace(/-/g,''), '', '/media/' + categoryKey]
    );
    await c.query(
      'INSERT INTO public.categories(id,name,slug,description,icon,sort_order,is_active) VALUES($1,$2,$3,$4,$5,2,false)',
      [inactiveCategoryId, 'CI inactive media category ' + inactiveCategoryId.slice(0,8), inactiveCategoryId.replace(/-/g,''), '', '/media/' + inactiveCategoryKey]
    );
    await c.query(`INSERT INTO public.products(id,name,category,description,image_url,weight_grams,karat,price_toman,pricing_mode,stock,is_active) VALUES($1,'CI public media product','انگشتر','',$2,1,18,1,'manual',0,true)`, [productId, '/media/' + objectKey]);
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const found = await c.query('SELECT mahgold_private.get_public_media_metadata($1) AS data', [objectKey]);
    if (!found.rows[0].data || found.rows[0].data.key !== objectKey || found.rows[0].data.mime_type !== 'image/webp' || found.rows[0].data.bytes !== 321) {
      throw new Error('public media metadata projection mismatch');
    }
    const missing = await c.query('SELECT mahgold_private.get_public_media_metadata($1) AS data', [randomUUID() + '.webp']);
    if (missing.rows[0].data !== null) throw new Error('unrecorded media unexpectedly visible');
    const unlinked = await c.query('SELECT mahgold_private.get_public_media_metadata($1) AS data', [unlinkedKey]);
    if (unlinked.rows[0].data !== null) throw new Error('unlinked upload unexpectedly public');
    const categoryImage = await c.query('SELECT mahgold_private.get_public_media_metadata($1) AS data', [categoryKey]);
    if (!categoryImage.rows[0].data || categoryImage.rows[0].data.key !== categoryKey) {
      throw new Error('active category image was not publicly visible');
    }
    const inactiveCategoryImage = await c.query('SELECT mahgold_private.get_public_media_metadata($1) AS data', [inactiveCategoryKey]);
    if (inactiveCategoryImage.rows[0].data !== null) {
      throw new Error('inactive category image unexpectedly public');
    }
    const malformed = await c.query("SELECT mahgold_private.get_public_media_metadata('../private.webp') AS data");
    if (malformed.rows[0].data !== null) throw new Error('malformed key unexpectedly visible');
    let directDenied = false;
    try { await c.query('SELECT * FROM mahgold_private.media_upload_audit LIMIT 1'); }
    catch (error) { directDenied = error.code === '42501'; }
    if (!directDenied) throw new Error('mahgoldi_mahgold_api unexpectedly has direct audit table read access');
    await c.query('RESET ROLE');
    console.log('PASS: Stage 45D audited public media metadata and runtime privilege boundary');
  } finally {
    await c.query('RESET ROLE').catch(() => {});
    await c.query('DELETE FROM public.products WHERE id=$1', [productId]).catch(() => {});
    await c.query('DELETE FROM public.categories WHERE id = ANY($1::uuid[])', [[activeCategoryId, inactiveCategoryId]]).catch(() => {});
    await c.query('DELETE FROM mahgold_private.media_upload_audit WHERE admin_user_id=$1', [adminId]).catch(() => {});
    await c.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=$1', [sessionDigest]).catch(() => {});
    await c.query('DELETE FROM public.store_admins WHERE user_id=$1', [adminId]).catch(() => {});
    await c.query('DELETE FROM public.app_users WHERE id=$1', [adminId]).catch(() => {});
    await c.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

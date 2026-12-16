'use strict';
// Stage 45F/45G PostgreSQL 13 integration: admin gallery auth, usage guard, MFA and tombstones.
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
  try { await promise; } catch (error) { caught = error.code === code; if (!caught) throw error; }
  if (!caught) throw new Error(label + ' did not fail with ' + code);
}
async function main() {
  const c = db(); await c.connect();
  const adminId = randomUUID(), sessionDigest = sha(token());
  const productId = randomUUID();
  const categoryId = randomUUID(), categoryName = 'Media test ' + adminId;
  const usedKey = randomUUID() + '.webp', categoryKey = randomUUID() + '.webp', freeKey = randomUUID() + '.webp';
  const usedProof = sha(token()), categoryProof = sha(token()), freeProof = sha(token());
  const previous = await c.query('SELECT content,updated_at,updated_by FROM public.site_content WHERE id=1');
  try {
    await c.query("INSERT INTO public.app_users(id,email,role) VALUES($1,$2,'admin')", [adminId, adminId + '@example.test']);
    await c.query('INSERT INTO public.store_admins(user_id) VALUES($1)', [adminId]);
    await c.query("INSERT INTO mahgold_private.auth_sessions(user_id,token_digest,csrf_digest,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')", [adminId, sessionDigest, 'e'.repeat(64)]);
    await c.query("INSERT INTO mahgold_private.admin_step_up(user_id,proof_digest,action_scope,expires_at) VALUES($1,$2,'media.delete',now()+interval '1 hour'),($1,$3,'media.delete',now()+interval '1 hour'),($1,$4,'media.delete',now()+interval '1 hour')", [adminId, usedProof, categoryProof, freeProof]);
    await c.query('SELECT mahgold_private.record_media_upload($1,$2,$3,$4,$5,$6)', [sessionDigest, usedKey, 'image/webp', 320, 240, 1200]);
    await c.query('SELECT mahgold_private.record_media_upload($1,$2,$3,$4,$5,$6)', [sessionDigest, categoryKey, 'image/webp', 400, 300, 1500]);
    await c.query('SELECT mahgold_private.record_media_upload($1,$2,$3,$4,$5,$6)', [sessionDigest, freeKey, 'image/webp', 640, 480, 2400]);
    const galleryPrimaryKey = randomUUID() + '.webp', gallerySecondaryKey = randomUUID() + '.webp';
    const galleryProof = sha(token());
    await c.query('SELECT mahgold_private.record_media_upload($1,$2,$3,$4,$5,$6)', [sessionDigest, galleryPrimaryKey, 'image/webp', 320, 240, 1200]);
    await c.query('SELECT mahgold_private.record_media_upload($1,$2,$3,$4,$5,$6)', [sessionDigest, gallerySecondaryKey, 'image/webp', 320, 240, 1200]);
    const galleryPrimaryId = (await c.query('SELECT id FROM mahgold_private.media_upload_audit WHERE object_key=$1', [galleryPrimaryKey])).rows[0].id;
    const gallerySecondaryId = (await c.query('SELECT id FROM mahgold_private.media_upload_audit WHERE object_key=$1', [gallerySecondaryKey])).rows[0].id;
    await c.query('INSERT INTO public.products(id,name,category,image_url) VALUES($1,$2,$3,$4)', [productId, 'Gallery test', 'rings', '/media/' + galleryPrimaryKey]);
    await c.query('INSERT INTO mahgold_private.product_media(product_id,media_id,sort_order,added_by) VALUES($1,$2,0,$3),($1,$4,1,$3)', [productId, galleryPrimaryId, adminId, gallerySecondaryId]);
    await c.query("INSERT INTO mahgold_private.admin_step_up(user_id,proof_digest,action_scope,expires_at) VALUES($1,$2,'media.delete',now()+interval '1 hour')", [adminId, galleryProof]);
    await c.query('INSERT INTO public.categories(id,name,icon) VALUES($1,$2,$3)', [categoryId, categoryName, '/media/' + categoryKey]);
    await c.query(
      'INSERT INTO public.site_content(id,content,updated_at,updated_by) VALUES(1,$1::jsonb,now(),$2) ' +
      'ON CONFLICT(id) DO UPDATE SET content=EXCLUDED.content,updated_at=now(),updated_by=EXCLUDED.updated_by',
      [JSON.stringify({ gallery: [{ image: '/media/' + usedKey }] }), adminId]
    );

    const galleryLinkDiagnostic = await c.query(
      `SELECT m.id AS media_id, pm.media_id AS linked_media_id,
              (pm.media_id IS NOT NULL) AS gallery_link_exists,
              pm.product_id, pm.sort_order, m.object_key
       FROM mahgold_private.media_upload_audit m
       LEFT JOIN mahgold_private.product_media pm ON pm.media_id = m.id
       WHERE m.object_key = $1`,
      [gallerySecondaryKey]
    );
    const listFunctionDiagnostic = await c.query(
      `SELECT pg_get_functiondef(
         'mahgold_private.admin_list_media(text,integer,bigint)'::regprocedure
       ) AS definition`
    );
    console.log('MEDIA_GALLERY_DIAGNOSTIC', JSON.stringify({
      galleryLink: galleryLinkDiagnostic.rows[0] || null,
      functionHasProductMediaPredicate: listFunctionDiagnostic.rows[0]?.definition?.includes('product_media') || false,
      functionDefinition: listFunctionDiagnostic.rows[0]?.definition || null
    }));

    await c.query('SET ROLE mahgoldi_mahgold_api');
    const list = await c.query('SELECT mahgold_private.admin_list_media($1,50,NULL) AS data', [sessionDigest]);
    const items = list.rows[0].data;
    const usedItem = items.find(item => item.key === usedKey);
    const categoryItem = items.find(item => item.key === categoryKey);
    const freeItem = items.find(item => item.key === freeKey);
    const secondaryItem = items.find(item => item.key === gallerySecondaryKey);
    if (!usedItem || usedItem.in_use !== true || !categoryItem || categoryItem.in_use !== true || !freeItem || freeItem.in_use !== false || !secondaryItem || secondaryItem.in_use !== true) {
      throw new Error('gallery list usage metadata mismatch: ' + JSON.stringify({ usedItem, categoryItem, freeItem, secondaryItem, expectedKeys: [usedKey, categoryKey, freeKey, gallerySecondaryKey] }));
    }
    const detail = await c.query('SELECT mahgold_private.admin_get_media($1,$2) AS data', [sessionDigest, usedKey]);
    if (!detail.rows[0].data || detail.rows[0].data.key !== usedKey) throw new Error('gallery detail lookup mismatch');
    const secondaryDetail = await c.query('SELECT mahgold_private.admin_get_media($1,$2) AS data', [sessionDigest, gallerySecondaryKey]);
    if (!secondaryDetail.rows[0].data || secondaryDetail.rows[0].data.in_use !== true) throw new Error('secondary gallery media detail usage mismatch');
    await expectCode(c.query('SELECT mahgold_private.admin_delete_media($1,$2,$3)', [sessionDigest, galleryProof, gallerySecondaryKey]), '23503', 'secondary gallery media deletion');
    const galleryStillActive = await c.query('SELECT mahgold_private.get_public_media_metadata($1) AS data', [gallerySecondaryKey]);
    if (!galleryStillActive.rows[0].data) throw new Error('secondary gallery media unexpectedly tombstoned');
    await c.query('SELECT mahgold_private.admin_set_product_gallery($1,$2,$3::bigint[])', [sessionDigest, productId, []]);
    const galleryDeleted = await c.query('SELECT mahgold_private.admin_delete_media($1,$2,$3) AS data', [sessionDigest, galleryProof, gallerySecondaryKey]);
    if (galleryDeleted.rows[0].data.deleted !== true) throw new Error('detached secondary gallery media could not be deleted');
    await expectCode(
      c.query('SELECT mahgold_private.admin_delete_media($1,$2,$3)', [sessionDigest, usedProof, usedKey]),
      '23503', 'site-content referenced media deletion'
    );
    await expectCode(
      c.query('SELECT mahgold_private.admin_delete_media($1,$2,$3)', [sessionDigest, categoryProof, categoryKey]),
      '23503', 'category icon referenced media deletion'
    );
    const stillActive = await c.query('SELECT mahgold_private.get_public_media_metadata($1) AS data', [usedKey]);
    const categoryStillActive = await c.query('SELECT mahgold_private.get_public_media_metadata($1) AS data', [categoryKey]);
    if (!stillActive.rows[0].data || !categoryStillActive.rows[0].data) throw new Error('referenced media was unexpectedly tombstoned');

    const deleted = await c.query('SELECT mahgold_private.admin_delete_media($1,$2,$3) AS data', [sessionDigest, freeProof, freeKey]);
    if (deleted.rows[0].data.deleted !== true || deleted.rows[0].data.key !== freeKey) throw new Error('media tombstone result mismatch');
    const hidden = await c.query('SELECT mahgold_private.get_public_media_metadata($1) AS data', [freeKey]);
    if (hidden.rows[0].data !== null) throw new Error('tombstoned media remains publicly readable');
    let directDenied = false;
    try { await c.query('SELECT * FROM mahgold_private.media_upload_audit LIMIT 1'); }
    catch (error) { directDenied = error.code === '42501'; }
    if (!directDenied) throw new Error('mahgoldi_mahgold_api unexpectedly has direct media audit SELECT');
    await c.query('RESET ROLE');
    const tombstone = await c.query('SELECT deleted_at FROM mahgold_private.media_upload_audit WHERE object_key=$1', [freeKey]);
    if (!tombstone.rows[0]?.deleted_at) throw new Error('media audit tombstone missing');
    const deleteAudit = await c.query('SELECT admin_user_id,object_key FROM mahgold_private.media_delete_audit WHERE object_key=$1', [freeKey]);
    if (deleteAudit.rowCount !== 1 || deleteAudit.rows[0].admin_user_id !== adminId) throw new Error('media deletion audit actor missing');
    console.log('PASS: Stage 45F/45G/58 primary and secondary gallery usage, media guards, MFA and tombstones');
  } finally {
    await c.query('RESET ROLE').catch(() => {});
    await c.query('DELETE FROM public.products WHERE id=$1', [productId]).catch(() => {});
    await c.query('DELETE FROM public.categories WHERE id=$1', [categoryId]).catch(() => {});
    if (previous.rowCount) {
      await c.query('UPDATE public.site_content SET content=$1,updated_at=$2,updated_by=$3 WHERE id=1',
        [previous.rows[0].content, previous.rows[0].updated_at, previous.rows[0].updated_by]).catch(() => {});
    } else {
      await c.query('DELETE FROM public.site_content WHERE id=1 AND updated_by=$1', [adminId]).catch(() => {});
    }
    await c.query('DELETE FROM mahgold_private.media_delete_audit WHERE admin_user_id=$1', [adminId]).catch(() => {});
    await c.query('DELETE FROM mahgold_private.media_upload_audit WHERE admin_user_id=$1', [adminId]).catch(() => {});
    await c.query('DELETE FROM mahgold_private.admin_step_up WHERE user_id=$1', [adminId]).catch(() => {});
    await c.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=$1', [sessionDigest]).catch(() => {});
    await c.query('DELETE FROM public.store_admins WHERE user_id=$1', [adminId]).catch(() => {});
    await c.query('DELETE FROM public.app_users WHERE id=$1', [adminId]).catch(() => {});
    await c.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

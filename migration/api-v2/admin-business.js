'use strict';

const crypto = require('node:crypto');
const express = require('express');
const { createRequireAdmin } = require('./admin-auth');
const { isExactNumericTypmodInput } = require('./numeric-typmod');
const { JEWELRY_CATEGORIES } = require('./pricing');
const { validatePrivatePricingConfig } = require('./pricing-contract');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CATEGORY_NAME_PATTERN = /^[^\u0000-\u001f\u007f<>]{2,80}$/u;
const CATEGORY_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ALLOWED_STATUSES = new Set([
  'awaiting_payment', 'cancelled', 'payment_failed',
  'processing', 'shipped', 'completed'
]);

function isValidCategoryName(value) { return typeof value === 'string' && value.trim() === value && CATEGORY_NAME_PATTERN.test(value); }
function isValidCategorySlug(value) { return typeof value === 'string' && value.length >= 2 && value.length <= 64 && CATEGORY_SLUG_PATTERN.test(value); }

function digest(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}
function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(a) || !/^[a-f0-9]{64}$/i.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

function isSafeContentUrl(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048 ||
      /[\u0000-\u001f\u007f]/.test(value)) return false;
  if (value.startsWith('/')) {
    if (value.startsWith('//') || value.includes('\\')) return false;
    let decoded;
    try { decoded = decodeURIComponent(value.split(/[?#]/, 1)[0]); } catch (_) { return false; }
    return !decoded.split('/').some(segment => segment === '.' || segment === '..');
  }
  if (value.startsWith('#')) return /^#[A-Za-z0-9_-]{1,128}$/.test(value);
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && !!parsed.hostname &&
      !parsed.username && !parsed.password;
  } catch (_) { return false; }
}

function validateSiteContent(value, limits = {}) {
  const maxBytes = limits.maxBytes || 262144, maxDepth = limits.maxDepth || 8, maxNodes = limits.maxNodes || 5000;
  const urlKeys = /^(?:href|url|src|image|image_url|imageUrl|link)$/i;
  let nodes = 0;
  function walk(item, depth, keyName = '') {
    if (++nodes > maxNodes || depth > maxDepth) return false;
    if (item === null || typeof item === 'boolean') return true;
    if (typeof item === 'number') return Number.isFinite(item);
    if (typeof item === 'string') return item.length <= 5000 &&
      !/<\s*\/?\s*[a-z][^>]*>/i.test(item) && !/javascript\s*:/i.test(item) &&
      !/vbscript\s*:/i.test(item) && !/data\s*:/i.test(item) &&
      !/\bon[a-z]+\s*=/i.test(item) && (!urlKeys.test(keyName) || isSafeContentUrl(item));
    if (Array.isArray(item)) return item.every(child => walk(child, depth + 1, keyName));
    if (typeof item === 'object') return Object.keys(item).length <= 500 &&
      Object.entries(item).every(([key, child]) => key.length > 0 && key.length <= 100 &&
        !/^(?:__proto__|prototype|constructor)$/i.test(key) && walk(child, depth + 1, key));
    return false;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value) || !walk(value, 0)) return false;
  try { return Buffer.byteLength(JSON.stringify(value), 'utf8') <= maxBytes; } catch (_) { return false; }
}

function createAdminBusinessRouter({ pool, rateHmacSecret }) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
  if (typeof rateHmacSecret !== 'string' || Buffer.byteLength(rateHmacSecret, 'utf8') < 32) {
    throw new Error('RATE_HMAC_SECRET must be at least 32 bytes');
  }

  const router = express.Router();
  const requireAdmin = createRequireAdmin(pool);

  function csrf(req, res, next) {
    const supplied = req.get('X-CSRF-Token') || '';
    const actual = supplied
      ? crypto.createHmac('sha256', rateHmacSecret).update('csrf:' + supplied).digest('hex')
      : '';
    if (!safeEqualHex(actual, req.admin.csrf_digest)) {
      return res.status(403).json({ ok: false, error: 'csrf_validation_failed' });
    }
    return next();
  }


  router.patch('/admin/site-content', requireAdmin, csrf, async (req, res, next) => {
    const body = req.body;
    if (!body || typeof body !== 'object' ||
        Array.isArray(body) || Object.keys(body).length !== 1 ||
        !Object.prototype.hasOwnProperty.call(body, 'content') || !validateSiteContent(body.content)) {
      return res.status(400).json({ ok: false, error: 'invalid_site_content_request' });
    }
    // A valid one-hour administrator session authorizes routine business changes.
    try {
      const result = await pool.query(
        'SELECT mahgold_private.admin_save_site_content($1,$2,$3::jsonb) AS data',
        [digest(req.rawSessionToken), null, JSON.stringify(body.content)]
      );
      return res.json({ ok: true, data: result.rows[0].data });
    } catch (error) {
      if (error.code === '28000') return res.status(401).json({ ok: false, error: 'admin_authentication_required' });
      if (error.code === '42501') return res.status(403).json({ ok: false, error: 'admin_permission_denied' });
      if (error.code === '22023') return res.status(400).json({ ok: false, error: 'invalid_site_content_request' });
      return next(error);
    }
  });


  // Read-only customer directory. No customer records, orders or account states are mutated here.
  router.get('/admin/customers', requireAdmin, csrf, async (req, res, next) => {
    const rawLimit = req.query.limit === undefined ? '25' : req.query.limit;
    const rawOffset = req.query.offset === undefined ? '0' : req.query.offset;
    const search = req.query.q === undefined ? null : req.query.q;
    if (typeof rawLimit !== 'string' || !/^(?:[1-9]\d?|100)$/.test(rawLimit) ||
        typeof rawOffset !== 'string' || !/^\d{1,6}$/.test(rawOffset) ||
        Number(rawOffset) > 100000 ||
        (search !== null && (typeof search !== 'string' || search.length > 80 || /[\u0000-\u001f\u007f]/.test(search)))) {
      return res.status(400).json({ ok:false, error:'invalid_admin_customer_list_request' });
    }
    const limit = Number(rawLimit), offset = Number(rawOffset), term = search?.trim() || null;
    try {
      const result = await pool.query(`
        SELECT id, full_name, phone, email, is_active, created_at,
          COUNT(*) OVER()::text AS total_count
        FROM public.app_users
        WHERE role = 'customer'
          AND ($1::text IS NULL OR concat_ws(' ', full_name, phone, email) ILIKE '%' || $1 || '%')
        ORDER BY created_at DESC, id DESC
        LIMIT $2 OFFSET $3
      `, [term, limit + 1, offset]);
      const rows = result.rows, hasMore = rows.length > limit;
      const items = rows.slice(0, limit).map(({ id, full_name, phone, email, is_active, created_at }) =>
        ({ id, full_name, phone, email, is_active, created_at }));
      const total = rows[0]?.total_count || (offset === 0 ? '0' : null);
      return res.json({ ok:true, data:{ items, total, has_more:hasMore, limit, offset } });
    } catch (error) {
      if (error.code === '42501') return res.status(403).json({ ok:false, error:'admin_permission_denied' });
      return next(error);
    }
  });

  router.get('/admin/orders', requireAdmin, csrf, async (req, res, next) => {
    const rawLimit = req.query.limit === undefined ? '25' : req.query.limit;
    if (typeof rawLimit !== 'string' || !/^(?:[1-9]\d?|100)$/.test(rawLimit))
      return res.status(400).json({ ok:false,error:'invalid_admin_order_list_request' });
    const limit=Number(rawLimit), status=req.query.status===undefined?null:req.query.status;
    const statuses=new Set(['pending','awaiting_payment','paid','processing','shipped','completed','cancelled','payment_failed']);
    if(status!==null&&(typeof status!=='string'||!statuses.has(status)))
      return res.status(400).json({ok:false,error:'invalid_admin_order_list_request'});
    let beforeAt=null,beforeId=null;
    if(req.query.cursor!==undefined){
      try{
        const raw=req.query.cursor;
        if(typeof raw!=='string'||raw.length>512||!/^[A-Za-z0-9_-]+$/.test(raw))throw Error('bad cursor');
        const decoded=Buffer.from(raw,'base64url').toString('utf8'),c=JSON.parse(decoded);
        if(!c||Object.keys(c).sort().join(',')!=='created_at,id'||typeof c.created_at!=='string'||
          Number.isNaN(Date.parse(c.created_at))||typeof c.id!=='string'||!UUID.test(c.id)||
          Buffer.from(decoded,'utf8').toString('base64url')!==raw)throw Error('bad cursor');
        beforeAt=new Date(c.created_at).toISOString();beforeId=c.id;
      }catch(_){return res.status(400).json({ok:false,error:'invalid_admin_order_list_request'});}
    }
    try{
      const result=await pool.query('SELECT mahgold_private.admin_list_orders($1,$2,$3,$4::timestamptz,$5::uuid) AS data',
        [digest(req.rawSessionToken),limit,status,beforeAt,beforeId]);
      const data=result.rows[0].data,items=Array.isArray(data.items)?data.items:[];
      const last=items[items.length-1],nextCursor=data.has_more&&last?
        Buffer.from(JSON.stringify({created_at:last.created_at,id:last.id}),'utf8').toString('base64url'):null;
      return res.json({ok:true,data:{items,next_cursor:nextCursor}});
    }catch(error){
      if(error.code==='28000')return res.status(401).json({ok:false,error:'admin_authentication_required'});
      if(error.code==='22023')return res.status(400).json({ok:false,error:'invalid_admin_order_list_request'});
      return next(error);
    }
  });

  router.post('/admin/orders/:orderId/shipment', requireAdmin, csrf, async (req, res, next) => {
    const orderId = req.params.orderId;
    const body = req.body || {};
    if (!UUID.test(orderId) || !body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).some(name => !['carrier','tracking_code','note'].includes(name)) ||
        typeof body.carrier !== 'string' || body.carrier.trim().length < 2 || body.carrier.trim().length > 80 ||
        typeof body.tracking_code !== 'string' || body.tracking_code.trim().length < 4 || body.tracking_code.trim().length > 100 ||
        (body.note !== undefined && (typeof body.note !== 'string' || body.note.trim().length > 500))) {
      return res.status(400).json({ ok:false,error:'invalid_order_shipment_request' });
    }
    try {
      const result = await pool.query(
        'SELECT mahgold_private.admin_create_order_shipment($1,$2::uuid,$3,$4,$5) AS data',
        [digest(req.rawSessionToken),orderId,body.carrier.trim(),body.tracking_code.trim(),(body.note||'').trim()]
      );
      return res.json({ok:true,data:result.rows[0].data});
    } catch (error) {
      if (error.code === '28000') return res.status(401).json({ok:false,error:'admin_authentication_required'});
      if (error.code === '42501') return res.status(403).json({ok:false,error:'admin_permission_denied'});
      if (error.code === 'P0002') return res.status(404).json({ok:false,error:'order_not_found'});
      if (error.code === '23514') return res.status(409).json({ok:false,error:'invalid_order_status_transition'});
      if (error.code === '23505') return res.status(409).json({ok:false,error:'order_shipment_already_exists'});
      if (error.code === '22023') return res.status(400).json({ok:false,error:'invalid_order_shipment_request'});
      return next(error);
    }
  });

  router.patch('/admin/orders/:orderId/status', requireAdmin, csrf, async (req, res, next) => {
    const orderId = req.params.orderId;
    const body = req.body || {};
    if (!UUID.test(orderId) ||
        Object.keys(body).some(name => !['status', 'note'].includes(name)) ||
        typeof body.status !== 'string' || !ALLOWED_STATUSES.has(body.status) ||
        (body.note !== undefined && typeof body.note !== 'string')) {
      return res.status(400).json({ ok: false, error: 'invalid_order_status_request' });
    }
    const note = body.note || '';
    if (note.length > 500) return res.status(400).json({ ok: false, error: 'invalid_order_status_note' });

    try {
      const result = await pool.query(
        'SELECT mahgold_private.admin_update_order_status($1, $2::uuid, $3, $4) AS data',
        [digest(req.rawSessionToken), orderId, body.status, note]
      );
      return res.json({ ok: true, data: result.rows[0].data });
    } catch (error) {
      if (error.code === '28000') return res.status(401).json({ ok: false, error: 'admin_authentication_required' });
      if (error.code === '42501') return res.status(403).json({ ok: false, error: 'admin_permission_denied' });
      if (error.code === 'P0002') return res.status(404).json({ ok: false, error: 'order_not_found' });
      if (error.code === '23514') return res.status(409).json({ ok: false, error: 'invalid_order_status_transition' });
      if (error.code === '22023') return res.status(400).json({ ok: false, error: 'invalid_order_status_request' });
      return next(error);
    }
  });



  // Administrator catalog reads use an explicit projection. Financial internals,
  // customer data and audit payloads are never selected or serialized here.
  function parseAdminPage(query, allowedKeys) {
    if (Object.keys(query).some(key => !allowedKeys.has(key))) return null;
    const rawLimit = query.limit === undefined ? '25' : query.limit;
    const rawOffset = query.offset === undefined ? '0' : query.offset;
    const active = query.active === undefined ? 'all' : query.active;
    if (typeof rawLimit !== 'string' || !/^(?:[1-9]\d?|100)$/.test(rawLimit) ||
        typeof rawOffset !== 'string' || !/^(?:0|[1-9]\d{0,4})$/.test(rawOffset) ||
        Number(rawOffset) > 10000 || !['all','active','inactive'].includes(active)) return null;
    return { limit: Number(rawLimit), offset: Number(rawOffset), active };
  }

  router.get('/admin/products', requireAdmin, csrf, async (req, res, next) => {
    const page = parseAdminPage(req.query, new Set(['limit','offset','active','category']));
    const category = req.query.category === undefined ? null : req.query.category;
    if (!page || (category !== null && !isValidCategoryName(category)))
      return res.status(400).json({ ok:false,error:'invalid_admin_product_list_request' });
    try {
      const result = await pool.query(
        'SELECT p.id,p.name,p.category,p.description,p.image_url,p.weight_grams,p.karat,p.price_toman,p.pricing_mode,p.stock,p.is_active,p.tag,p.attributes,p.labor_mode,p.labor_value,p.seller_profit_percent,p.commission_percent,p.vat_percent,p.created_at,p.updated_at ' +
        'FROM public.products p WHERE EXISTS (SELECT 1 FROM public.categories c WHERE c.name=p.category) ' +
        'AND ($1::text IS NULL OR p.category=$1) AND ($2::text=\'all\' OR p.is_active=($2::text=\'active\')) ' +
        'ORDER BY p.created_at DESC,p.id ASC LIMIT $3 OFFSET $4',
        [category,page.active,page.limit+1,page.offset]
      );
      const hasMore=result.rows.length>page.limit;
      const items=result.rows.slice(0,page.limit).map(row => ({
        id:row.id,name:row.name,category:row.category,description:row.description,
        image_url:row.image_url,weight_grams:row.weight_grams,karat:row.karat,
        price_toman:row.price_toman,pricing_mode:row.pricing_mode,stock:row.stock,
        is_active:row.is_active,tag:row.tag,attributes:row.attributes,
        labor_mode:row.labor_mode,labor_value:row.labor_value,
        seller_profit_percent:row.seller_profit_percent,commission_percent:row.commission_percent,
        vat_percent:row.vat_percent,created_at:row.created_at,updated_at:row.updated_at
      }));
      return res.json({ok:true,data:{items,limit:page.limit,offset:page.offset,has_more:hasMore}});
    } catch(error) { return next(error); }
  });

  router.get('/admin/categories', requireAdmin, csrf, async (req, res, next) => {
    const page = parseAdminPage(req.query, new Set(['limit','offset','active']));
    if (!page) return res.status(400).json({ok:false,error:'invalid_admin_category_list_request'});
    try {
      const result = await pool.query(
        'SELECT id,name,slug,description,icon,sort_order,is_active,created_at ' +
        'FROM public.categories WHERE true ' +
        'AND ($1::text=\'all\' OR is_active=($1::text=\'active\')) ' +
        'ORDER BY sort_order ASC,name ASC,id ASC LIMIT $2 OFFSET $3',
        [page.active,page.limit+1,page.offset]
      );
      const hasMore=result.rows.length>page.limit;
      const items=result.rows.slice(0,page.limit).map(row => ({
        id:row.id,name:row.name,slug:row.slug,description:row.description,
        icon:row.icon,sort_order:row.sort_order,is_active:row.is_active,created_at:row.created_at
      }));
      return res.json({ok:true,data:{items,limit:page.limit,offset:page.offset,has_more:hasMore}});
    } catch(error) { return next(error); }
  });

  // Product gallery reads and writes go through session-checked SECURITY DEFINER functions.
  router.get('/admin/products/:productId/gallery', requireAdmin, csrf, async (req, res, next) => {
    const productId = req.params.productId;
    if (!UUID.test(productId)) return res.status(400).json({ ok:false,error:'invalid_product_id' });
    try {
      const result = await pool.query(
        'SELECT mahgold_private.admin_get_product_gallery($1,$2::uuid) AS data',
        [digest(req.rawSessionToken), productId]
      );
      return res.json({ ok:true,data:{ items:result.rows[0].data } });
    } catch (error) {
      if (error.code === '28000') return res.status(401).json({ ok:false,error:'admin_authentication_required' });
      if (error.code === '22023') return res.status(400).json({ ok:false,error:'invalid_product_gallery_request' });
      if (error.code === 'P0002') return res.status(404).json({ ok:false,error:'product_not_found' });
      return next(error);
    }
  });

  router.put('/admin/products/:productId/gallery', requireAdmin, csrf, async (req, res, next) => {
    const productId = req.params.productId;
    const body = req.body;
    if (!UUID.test(productId)) return res.status(400).json({ ok:false,error:'invalid_product_id' });
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).length !== 1 || !Object.prototype.hasOwnProperty.call(body,'media_ids') ||
        !Array.isArray(body.media_ids) || body.media_ids.length > 100 ||
        body.media_ids.some(id => !Number.isSafeInteger(id) || id <= 0) ||
        new Set(body.media_ids).size !== body.media_ids.length) {
      return res.status(400).json({ ok:false,error:'invalid_product_gallery_request' });
    }
    try {
      const result = await pool.query(
        'SELECT mahgold_private.admin_set_product_gallery($1,$2::uuid,$3::bigint[]) AS data',
        [digest(req.rawSessionToken), productId, body.media_ids]
      );
      return res.json({ ok:true,data:result.rows[0].data });
    } catch (error) {
      if (error.code === '28000') return res.status(401).json({ ok:false,error:'admin_authentication_required' });
      if (error.code === '42501') return res.status(403).json({ ok:false,error:'admin_permission_denied' });
      if (error.code === 'P0002') return res.status(404).json({ ok:false,error:'product_not_found' });
      if (error.code === '23503') return res.status(409).json({ ok:false,error:'product_gallery_media_unavailable' });
      if (error.code === '22023') return res.status(400).json({ ok:false,error:'invalid_product_gallery_request' });
      return next(error);
    }
  });

  const productFields = new Set([
    'name', 'category', 'description', 'image_url', 'weight_grams', 'karat',
    'price_toman', 'stock', 'is_active', 'pricing_mode', 'tag', 'attributes',
    'labor_mode', 'labor_value', 'seller_profit_percent', 'commission_percent', 'vat_percent'
  ]);

  async function saveProduct(req, res, next, productId) {
    const body = req.body;
    const privateFields = ['labor_mode','labor_value','seller_profit_percent','commission_percent','vat_percent'];
    const hasPrivateFields = body && privateFields.some(name => Object.prototype.hasOwnProperty.call(body, name));
    let validationError = null;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      validationError = 'invalid_product_fields';
    } else if (Object.keys(body).some(name => !productFields.has(name))) {
      validationError = 'unknown_product_field';
    } else if (!isValidCategoryName(body.category)) {
      validationError = 'invalid_product_category';
    } else if (!['manual', 'auto'].includes(body.pricing_mode)) {
      validationError = 'invalid_product_pricing_mode';
    } else if (body.pricing_mode === 'manual' &&
        (!Number.isSafeInteger(body.price_toman) || body.price_toman < 0)) {
      validationError = 'invalid_manual_product_price';
    } else if (body.pricing_mode === 'manual' && hasPrivateFields) {
      validationError = 'invalid_auto_pricing_configuration';
    } else if (body.pricing_mode === 'auto' &&
        (Object.prototype.hasOwnProperty.call(body, 'price_toman') ||
         !JEWELRY_CATEGORIES.has(body.category) ||
         typeof body.weight_grams !== 'number' || body.weight_grams <= 0 ||
         !validatePrivatePricingConfig(Object.fromEntries(
           privateFields.map(name => [name, body[name]])
         )).ok)) {
      validationError = 'invalid_auto_pricing_configuration';
    } else if (!Number.isSafeInteger(body.stock) || body.stock < 0) {
      validationError = 'invalid_product_stock';
    } else if (typeof body.weight_grams !== 'number' || !Number.isFinite(body.weight_grams) ||
        body.weight_grams < 0 || !isExactNumericTypmodInput(String(body.weight_grams), 12, 3) ||
        body.weight_grams > 999999999) {
      validationError = 'invalid_product_weight';
    } else if (typeof body.karat !== 'number' || !Number.isFinite(body.karat) ||
        body.karat <= 0 || body.karat > 24 || !isExactNumericTypmodInput(String(body.karat), 5, 2)) {
      validationError = 'invalid_product_karat';
    } else if (typeof body.name !== 'string' || !body.name.trim() ||
        typeof body.description !== 'string') {
      validationError = 'invalid_product_fields';
    } else if (typeof body.is_active !== 'boolean') {
      validationError = 'invalid_product_active_flag';
    }
    if (validationError) {
      return res.status(400).json({ ok: false, error: validationError });
    }
    const stepUpToken = req.get('X-Admin-Step-Up-Token') || '';
    if (stepUpToken.length < 32 || stepUpToken.length > 256) {
      return res.status(403).json({ ok: false, error: 'admin_step_up_required' });
    }
    try {
      const result = await pool.query(
        'SELECT mahgold_private.admin_save_product($1, $2, $3::uuid, $4::jsonb) AS data',
        [digest(req.rawSessionToken), digest(stepUpToken), productId, JSON.stringify(body)]
      );
      return res.status(productId ? 200 : 201).json({ ok: true, data: result.rows[0].data });
    } catch (error) {
      if (error.code === '28000') return res.status(401).json({ ok: false, error: 'admin_authentication_required' });
      if (error.code === '42501') return res.status(403).json({ ok: false, error: 'admin_permission_denied' });
      if (error.code === '22023') {
        const known = new Set([
          'invalid_product_request','unknown_product_field','invalid_product_pricing_mode',
          'invalid_product_fields','invalid_product_weight','invalid_product_karat',
          'invalid_product_stock','invalid_product_active_flag','invalid_manual_product_price',
          'invalid_auto_pricing_configuration','invalid_product_image_url','invalid_product_tag',
          'invalid_product_attributes','gold_quote_stale_or_invalid','gold_quote_history_missing'
        ]);
        return res.status(400).json({
          ok: false,
          error: known.has(error.message) ? error.message : 'invalid_product_request'
        });
      }
      if (error.code === '22003') {
        return res.status(400).json({
          ok: false,
          error: error.message === 'calculated_price_out_of_range'
            ? 'calculated_price_out_of_range' : 'invalid_product_numeric_range'
        });
      }
      if (error.code === '23514') {
        return res.status(409).json({ ok: false, error: 'product_constraint_violation' });
      }
      if (error.code === 'P0002') return res.status(404).json({ ok: false, error: 'product_not_found' });
      if (error.code === '55000') return res.status(409).json({ ok: false, error: 'inventory_adjustment_required' });
      return next(error);
    }
  }

  router.post('/admin/products', requireAdmin, csrf, (req, res, next) =>
    saveProduct(req, res, next, null)
  );

  router.patch('/admin/products/:productId', requireAdmin, csrf, (req, res, next) => {
    if (!UUID.test(req.params.productId)) {
      return res.status(400).json({ ok: false, error: 'invalid_product_id' });
    }
    return saveProduct(req, res, next, req.params.productId);
  });


  const categoryFields = new Set(['name', 'slug', 'description', 'icon', 'sort_order', 'is_active']);
  async function saveCategory(req, res, next, categoryId) {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).some(name => !categoryFields.has(name)) ||
        !isValidCategoryName(body.name) || !isValidCategorySlug(body.slug) ||
        typeof body.description !== 'string' ||
        !(body.icon === null || typeof body.icon === 'string') ||
        !Number.isSafeInteger(body.sort_order) ||
        typeof body.is_active !== 'boolean') {
      return res.status(400).json({ ok: false, error: 'invalid_category_request' });
    }
    try {
      const result = await pool.query(
        'SELECT mahgold_private.admin_save_category($1, $2, $3::uuid, $4::jsonb) AS data',
        [digest(req.rawSessionToken), null, categoryId, JSON.stringify(body)]
      );
      return res.status(categoryId ? 200 : 201).json({ ok: true, data: result.rows[0].data });
    } catch (error) {
      if (error.code === '28000') return res.status(401).json({ ok: false, error: 'admin_authentication_required' });
      if (error.code === '42501') return res.status(403).json({ ok: false, error: 'admin_permission_denied' });
      if (error.code === '23505') return res.status(409).json({ ok: false, error: 'category_name_or_slug_already_exists' });
      if (error.code === '22023') {
        const known = new Set(['invalid_category_request','invalid_category_name','invalid_category_slug','invalid_category_fields','unknown_category_field']);
        return res.status(400).json({ ok: false, error: known.has(error.message) ? error.message : 'invalid_category_request' });
      }
      if (error.code === '23514') return res.status(409).json({ ok: false, error: 'category_in_use_or_invalid_transition' });
      if (error.code === 'P0002') return res.status(404).json({ ok: false, error: 'category_not_found' });
      return next(error);
    }
  }

  router.post('/admin/categories', requireAdmin, csrf, (req, res, next) =>
    saveCategory(req, res, next, null)
  );

  router.patch('/admin/categories/:categoryId', requireAdmin, csrf, (req, res, next) => {
    if (!UUID.test(req.params.categoryId)) {
      return res.status(400).json({ ok: false, error: 'invalid_category_id' });
    }
    return saveCategory(req, res, next, req.params.categoryId);
  });

  router.post('/admin/inventory/reconcile', requireAdmin, csrf, async (req, res, next) => {
    const body = req.body || {};
    const allowed = new Set(['apply', 'batchSize']);
    if (Object.keys(body).some(name => !allowed.has(name)) ||
        (body.apply !== undefined && typeof body.apply !== 'boolean') ||
        (body.batchSize !== undefined &&
          (!Number.isInteger(body.batchSize) || body.batchSize < 1 || body.batchSize > 500))) {
      return res.status(400).json({ ok: false, error: 'invalid_inventory_reconciliation_request' });
    }

    const apply = body.apply === true;
    const batchSize = body.batchSize === undefined ? 100 : body.batchSize;
    try {
      const result = await pool.query(
        'SELECT mahgold_private.admin_reconcile_inventory($1, $2, $3, $4) AS data',
        [digest(req.rawSessionToken), null, apply, batchSize]
      );
      return res.json({ ok: true, data: result.rows[0].data });
    } catch (error) {
      if (error.code === '28000') return res.status(401).json({ ok: false, error: 'admin_authentication_required' });
      if (error.code === '42501') return res.status(403).json({ ok: false, error: 'admin_permission_denied' });
      if (error.code === '22023') return res.status(400).json({ ok: false, error: 'invalid_inventory_reconciliation_request' });
      return next(error);
    }
  });



  router.get('/admin/inventory/adjustments', requireAdmin, csrf, async (req, res, next) => {
    const allowed = new Set(['product_id','limit','offset']);
    if (Object.keys(req.query).some(key => !allowed.has(key)))
      return res.status(400).json({ ok:false,error:'invalid_inventory_history_request' });
    const productId = req.query.product_id === undefined ? null : req.query.product_id;
    const rawLimit = req.query.limit === undefined ? '50' : req.query.limit;
    const rawOffset = req.query.offset === undefined ? '0' : req.query.offset;
    if ((productId !== null && (typeof productId !== 'string' || !UUID.test(productId))) ||
        typeof rawLimit !== 'string' || !/^(?:[1-9]\d?|100)$/.test(rawLimit) ||
        typeof rawOffset !== 'string' || !/^(?:0|[1-9]\d{0,5})$/.test(rawOffset) ||
        Number(rawOffset) > 100000)
      return res.status(400).json({ ok:false,error:'invalid_inventory_history_request' });
    try {
      const result = await pool.query(
        'SELECT mahgold_private.admin_list_inventory_adjustments($1,$2::uuid,$3::integer,$4::integer) AS data',
        [digest(req.rawSessionToken), productId, Number(rawLimit), Number(rawOffset)]
      );
      return res.json({ ok:true,data:result.rows[0].data });
    } catch (error) {
      if (error.code === '28000') return res.status(401).json({ ok:false,error:'admin_authentication_required' });
      if (error.code === '22023') return res.status(400).json({ ok:false,error:'invalid_inventory_history_request' });
      return next(error);
    }
  });

  router.post('/admin/inventory/adjust', requireAdmin, csrf, async (req, res, next) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).length !== 3 ||
        !Object.prototype.hasOwnProperty.call(body, 'product_id') ||
        !Object.prototype.hasOwnProperty.call(body, 'delta_units') ||
        !Object.prototype.hasOwnProperty.call(body, 'reason') ||
        typeof body.product_id !== 'string' || !UUID.test(body.product_id) ||
        !Number.isSafeInteger(body.delta_units) || body.delta_units === 0 ||
        body.delta_units < -2147483648 || body.delta_units > 2147483647 ||
        typeof body.reason !== 'string' ||
        body.reason.trim().length < 1 || body.reason.trim().length > 500 ||
        /[\u0000-\u001f\u007f]/.test(body.reason)) {
      return res.status(400).json({ ok: false, error: 'invalid_inventory_adjustment_request' });
    }
    try {
      const result = await pool.query(
        'SELECT mahgold_private.admin_adjust_inventory($1,$2::uuid,$3::integer,$4) AS data',
        [digest(req.rawSessionToken), body.product_id, body.delta_units, body.reason.trim()]
      );
      return res.json({ ok: true, data: result.rows[0].data });
    } catch (error) {
      if (error.code === '28000') return res.status(401).json({ ok: false, error: 'admin_authentication_required' });
      if (error.code === '42501') return res.status(403).json({ ok: false, error: 'admin_permission_denied' });
      if (error.code === 'P0002') return res.status(404).json({ ok: false, error: 'product_not_found' });
      if (error.code === '22023' || error.code === '22003') return res.status(400).json({ ok: false, error: 'invalid_inventory_adjustment_request' });
      return next(error);
    }
  });

  router.post('/admin/market-quotes/gold-18k/manual', requireAdmin, csrf, (_req, res) => {
    return res.status(423).json({ ok: false, error: 'pricing_reconciliation_pending' });
  });

  router.post('/admin/market-quotes/gold-18k/provider-handoff', requireAdmin, csrf, (_req, res) => {
    return res.status(423).json({ ok: false, error: 'pricing_reconciliation_pending' });
  });

  router.get('/admin/store-settings', requireAdmin, csrf, async (_req, res, next) => {
    try {
      const result = await pool.query('SELECT store_name FROM public.store_settings WHERE id=1');
      return res.json({ ok: true, data: { store_name: result.rows[0]?.store_name || '' } });
    } catch (error) {
      return next(error);
    }
  });

  router.patch('/admin/store-settings', requireAdmin, csrf, async (req, res, next) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).length !== 1 || !Object.prototype.hasOwnProperty.call(body, 'store_name') ||
        typeof body.store_name !== 'string' || body.store_name.trim().length < 2 ||
        body.store_name.length > 120 || /[<>\u0000-\u001f\u007f]/.test(body.store_name)) {
      return res.status(400).json({ ok: false, error: 'invalid_public_store_settings_request' });
    }
    try {
      const result = await pool.query(
        'SELECT mahgold_private.admin_save_public_store_name($1,$2,$3) AS data',
        [digest(req.rawSessionToken), null, body.store_name.trim()]
      );
      return res.json({ ok: true, data: result.rows[0].data });
    } catch (error) {
      if (error.code === '28000') return res.status(401).json({ ok: false, error: 'admin_authentication_required' });
      if (error.code === '42501') return res.status(403).json({ ok: false, error: 'admin_permission_denied' });
      if (error.code === '22023') return res.status(400).json({ ok: false, error: 'invalid_public_store_settings_request' });
      return next(error);
    }
  });


  // Read-only operational health for the Talasanj 18k provider. This never calls the provider.
  router.get('/admin/market-quotes/provider-health', requireAdmin, csrf, async (_req, res) => {
    try {
      const result = await pool.query(`
        WITH clock AS (
          SELECT clock_timestamp() AS as_of
        ), state AS (
          SELECT provider, symbol, active_attempt_id, last_attempt_at,
                 last_provider_success_at, last_sync_success_at,
                 last_sync_success_observed_at, last_error_at,
                 last_error_stage, last_error_code, updated_at
          FROM mahgold_private.provider_health_state
          WHERE provider = 'talasanj' AND symbol = 'gold_18k'
        )
        SELECT
          'talasanj'::text AS provider,
          'gold_18k'::text AS symbol,
          clock.as_of,
          300::integer AS freshness_limit_seconds,
          state.last_attempt_at,
          state.last_provider_success_at,
          state.last_sync_success_at,
          state.last_sync_success_observed_at,
          state.last_error_at,
          state.last_error_stage,
          state.last_error_code,
          CASE
            WHEN state.last_sync_success_at IS NULL THEN 'unknown'
            WHEN state.last_sync_success_at > clock.as_of THEN 'unhealthy'
            WHEN clock.as_of - state.last_sync_success_at > interval '300 seconds' THEN 'unhealthy'
            WHEN state.last_error_at > state.last_sync_success_at THEN 'degraded'
            ELSE 'healthy'
          END AS health
        FROM clock
        LEFT JOIN state ON true
      `);
      const row = result.rows[0];
      res.set('Cache-Control', 'no-store');
      return res.json({
        ok: true,
        data: {
          provider: row.provider,
          symbol: row.symbol,
          health: row.health,
          freshness_limit_seconds: row.freshness_limit_seconds,
          as_of: row.as_of,
          last_attempt_at: row.last_attempt_at,
          last_provider_success_at: row.last_provider_success_at,
          last_sync_success_at: row.last_sync_success_at,
          last_sync_success_observed_at: row.last_sync_success_observed_at,
          last_error: row.last_error_at === null ? null : {
            at: row.last_error_at,
            stage: row.last_error_stage,
            code: row.last_error_code
          }
        }
      });
    } catch (_error) {
      console.error('Talasanj provider health read failed:', 'provider_health_unavailable');
      return res.status(503).json({ ok: false, error: 'provider_health_unavailable' });
    }
  });

  // Read-only dashboard summary. Return aggregates only; never expose customer/order PII.
  router.get('/admin/dashboard/summary', requireAdmin, csrf, async (_req, res, next) => {
    try {
      const result = await pool.query(`
        WITH sales_amount AS (
          SELECT
            COALESCE(SUM(o.total_toman) FILTER (
              WHERE COALESCE(o.paid_at, o.created_at) >= date_trunc('day', now())
                AND COALESCE(o.paid_at, o.created_at) < date_trunc('day', now()) + interval '1 day'
            ), 0)::text AS today_sales_toman,
            COALESCE(SUM(o.total_toman) FILTER (
              WHERE COALESCE(o.paid_at, o.created_at) >= date_trunc('month', now())
                AND COALESCE(o.paid_at, o.created_at) < date_trunc('month', now()) + interval '1 month'
            ), 0)::text AS month_sales_toman
          FROM public.orders o
          WHERE o.archived_at IS NULL AND o.deleted_at IS NULL
            AND o.status IN ('paid','processing','shipped','completed')
        ),
        sales_weight AS (
          SELECT
            COALESCE(SUM(oi.weight_grams * oi.quantity) FILTER (
              WHERE COALESCE(o.paid_at, o.created_at) >= date_trunc('day', now())
                AND COALESCE(o.paid_at, o.created_at) < date_trunc('day', now()) + interval '1 day'
            ), 0)::text AS today_weight_grams,
            COALESCE(SUM(oi.weight_grams * oi.quantity) FILTER (
              WHERE COALESCE(o.paid_at, o.created_at) >= date_trunc('month', now())
                AND COALESCE(o.paid_at, o.created_at) < date_trunc('month', now()) + interval '1 month'
            ), 0)::text AS month_weight_grams
          FROM public.orders o
          JOIN public.order_items oi ON oi.order_id = o.id
          WHERE o.archived_at IS NULL AND o.deleted_at IS NULL
            AND o.status IN ('paid','processing','shipped','completed')
        ),
        pending AS (
          SELECT COUNT(*)::text AS new_orders
          FROM public.orders
          WHERE archived_at IS NULL AND deleted_at IS NULL
            AND status IN ('pending','awaiting_payment')
        ),
        inventory AS (
          SELECT
            COUNT(*) FILTER (WHERE stock = 0)::text AS out_of_stock_products,
            COALESCE(SUM(stock), 0)::text AS available_units,
            COALESCE(SUM(weight_grams * stock), 0)::text AS available_weight_grams
          FROM public.products
          WHERE is_active = true
        ),
        quote AS (
          SELECT symbol, price_toman::text AS price_toman, observed_at,
                 (is_live AND observed_at >= now() - interval '5 minutes'
                   AND observed_at <= now() + interval '1 minute') AS is_live, source
          FROM public.market_quotes
          WHERE symbol = 'gold_18k'
          ORDER BY observed_at DESC, id DESC
          LIMIT 1
        )
        SELECT sales_amount.*, sales_weight.today_weight_grams, sales_weight.month_weight_grams,
          pending.new_orders, inventory.out_of_stock_products,
          inventory.available_units, inventory.available_weight_grams,
          quote.price_toman AS gold18k_price_toman,
          quote.observed_at AS gold18k_observed_at,
          quote.is_live AS gold18k_is_live,
          quote.source AS gold18k_source
        FROM sales_amount CROSS JOIN sales_weight CROSS JOIN pending CROSS JOIN inventory
        LEFT JOIN quote ON true
      `);
      const row = result.rows[0];
      return res.json({ ok: true, data: {
        today_sales_toman: row.today_sales_toman,
        month_sales_toman: row.month_sales_toman,
        today_weight_grams: row.today_weight_grams,
        month_weight_grams: row.month_weight_grams,
        new_orders: row.new_orders,
        out_of_stock_products: row.out_of_stock_products,
        available_units: row.available_units,
        available_weight_grams: row.available_weight_grams,
        gold18k: row.gold18k_price_toman === null ? null : {
          price_toman: row.gold18k_price_toman,
          observed_at: row.gold18k_observed_at,
          is_live: row.gold18k_is_live,
          source: row.gold18k_source
        }
      }});
    } catch (error) { return next(error); }
  });

  return router;
}

module.exports = { createAdminBusinessRouter, digest, validateSiteContent };

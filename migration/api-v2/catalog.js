'use strict';

const express = require('express');
const { validateGoldQuote } = require('./pricing');

const ALLOWED_CATEGORIES = Object.freeze(['انگشتر','گردنبند','دستبند','النگو','گوشواره','آویز و پلاک','زنجیر','پابند','سرویس طلا','سایر زیورآلات']);

function isValidCategoryName(value) {
  return typeof value === 'string' && value === value.trim() &&
    value.length >= 2 && value.length <= 80 &&
    !/[<>\u0000-\u001f\u007f]/u.test(value);
}
const PUBLIC_PRODUCT_FIELDS = Object.freeze([
  'id', 'name', 'category', 'description', 'image_url', 'gallery_images', 'weight_grams',
  'karat', 'price_toman', 'stock', 'tag', 'attributes'
]);

function parseLimit(value) {
  if (value === undefined) return 50;
  if (typeof value !== 'string' || !/^\d{1,3}$/.test(value)) return null;
  const parsed = Number(value);
  return parsed >= 1 && parsed <= 100 ? parsed : null;
}

function parseSearchQuery(value) {
  if (value === undefined) return { ok: true, query: null };
  if (typeof value !== 'string' || value.length > 120 || /[\u0000-\u001f\u007f]/u.test(value)) {
    return { ok: false, query: null };
  }
  const query = value.trim();
  if (query.length > 100) return { ok: false, query: null };
  return { ok: true, query: query || null };
}

function parseSort(value) {
  if (value === undefined || value === 'newest') return { ok: true, sort: 'newest' };
  if (value === 'oldest') return { ok: true, sort: 'oldest' };
  return { ok: false, sort: null };
}

function parseAvailability(value) {
  if (value === undefined || value === 'all') return { ok: true, availability: 'all' };
  if (value === 'available') return { ok: true, availability: 'available' };
  return { ok: false, availability: null };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseCursor(value) {
  if (value === undefined) return { ok: true, cursor: null };
  if (typeof value !== 'string' || value.length < 1 || value.length > 512 ||
      !/^[A-Za-z0-9_-]+$/.test(value)) return { ok: false, cursor: null };
  try {
    const bytes = Buffer.from(value, 'base64url');
    if (bytes.toString('base64url') !== value) return { ok: false, cursor: null };
    const decoded = JSON.parse(bytes.toString('utf8'));
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded) ||
        Object.keys(decoded).sort().join(',') !== 'created_at,id' ||
        typeof decoded.created_at !== 'string' || decoded.created_at.length > 64 ||
        !Number.isFinite(Date.parse(decoded.created_at)) ||
        typeof decoded.id !== 'string' || !UUID.test(decoded.id)) {
      return { ok: false, cursor: null };
    }
    return { ok: true, cursor: { created_at: decoded.created_at, id: decoded.id } };
  } catch (_) {
    return { ok: false, cursor: null };
  }
}

function encodeCursor(row) {
  if (!row || typeof row.cursor_created_at !== 'string' ||
      !Number.isFinite(Date.parse(row.cursor_created_at)) ||
      typeof row.id !== 'string' || !UUID.test(row.id)) {
    throw new Error('catalog_cursor_source_invalid');
  }
  return Buffer.from(JSON.stringify({
    created_at: row.cursor_created_at,
    id: row.id
  }), 'utf8').toString('base64url');
}

function isPositiveWholeToman(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return false;
  try { return BigInt(value) > 0n; } catch (_) { return false; }
}

function projectPublicProduct(row) {
  const product = {};
  for (const field of PUBLIC_PRODUCT_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(row, field)) product[field] = row[field];
  }
  const mode = row.pricing_mode === 'manual' || row.pricing_mode === 'auto'
    ? row.pricing_mode : 'unknown';
  product.pricing_mode = mode;
  const manualPriceVerified = mode === 'manual' && isPositiveWholeToman(row.price_toman);
  product.pricing_status = mode === 'manual'
    ? (manualPriceVerified ? 'manual' : 'unavailable') : 'unverified';
  product.pricing_verified = manualPriceVerified;
  return product;
}

function createCatalogRouter({ pool, now = () => Date.now() }) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
  if (typeof now !== 'function') throw new Error('now must be a function');
  const router = express.Router();

  router.get('/site-content', async (_req, res, next) => {
    try {
      const result = await pool.query('SELECT content, updated_at FROM public.site_content WHERE id=1');
      return res.json({
        ok: true,
        content: result.rowCount === 1 ? result.rows[0].content : {},
        updated_at: result.rowCount === 1 ? result.rows[0].updated_at : null
      });
    } catch (error) { return next(error); }
  });

  router.get('/store-settings', async (_req, res, next) => {
    try {
      // Deliberately exclude financial markup and internal provider diagnostics.
      const result = await pool.query(
        'SELECT store_name, currency, price_provider_status, updated_at ' +
        'FROM public.store_settings WHERE id=1'
      );
      const row = result.rowCount === 1 ? result.rows[0] : null;
      return res.json({
        ok: true,
        settings: row ? {
          store_name: row.store_name,
          currency: row.currency,
          price_provider_status: row.price_provider_status,
          updated_at: row.updated_at
        } : null
      });
    } catch (error) { return next(error); }
  });

  router.get('/categories', async (_req, res, next) => {
    try {
      const result = await pool.query(
        'SELECT id, name, slug, description, icon, sort_order ' +
        'FROM public.categories WHERE is_active = true ' +
        'ORDER BY sort_order ASC, name ASC, id ASC'
      );
      return res.json({ ok: true, categories: result.rows });
    } catch (error) { return next(error); }
  });

  router.get('/products/:id', async (req, res, next) => {
    const id = req.params.id;
    if (typeof id !== 'string' || !UUID.test(id)) {
      return res.status(400).json({ ok: false, error: 'invalid_product_id' });
    }
    try {
      const result = await pool.query(
        'SELECT p.id, p.name, p.category, p.description, p.image_url, p.weight_grams, p.karat, ' +
        'p.price_toman, p.pricing_mode, p.stock, p.tag, p.attributes, ' +
        'mahgold_private.get_public_product_gallery(p.id) AS gallery_images ' +
        'FROM public.products p WHERE p.id = $1::uuid AND p.is_active = true ' +
        'AND EXISTS (SELECT 1 FROM public.categories c ' +
        'WHERE c.name = p.category AND c.is_active = true) LIMIT 1',
        [id]
      );
      if (result.rowCount !== 1) {
        return res.status(404).json({ ok: false, error: 'product_not_found' });
      }
      return res.json({ ok: true, product: projectPublicProduct(result.rows[0]) });
    } catch (error) { return next(error); }
  });

  router.get('/products', async (req, res, next) => {
    const limit = parseLimit(req.query.limit);
    const category = req.query.category === undefined ? null : req.query.category;
    const parsedSearch = parseSearchQuery(req.query.q);
    const parsedSort = parseSort(req.query.sort);
    const parsedAvailability = parseAvailability(req.query.availability);
    const parsedCursor = parseCursor(req.query.cursor);
    if (limit === null || !parsedSearch.ok || !parsedSort.ok || !parsedAvailability.ok || !parsedCursor.ok ||
        (category !== null && !isValidCategoryName(category))) {
      return res.status(400).json({ ok: false, error: 'invalid_catalog_query' });
    }
    const cursor = parsedCursor.cursor;
    const search = parsedSearch.query;
    const sort = parsedSort.sort;
    const availability = parsedAvailability.availability;
    try {
      if (category !== null) {
        const categoryResult = await pool.query(
          'SELECT 1 FROM public.categories WHERE is_active = true AND name = $1 LIMIT 1',
          [category]
        );
        if (!categoryResult.rowCount) {
          return res.status(400).json({ ok: false, error: 'invalid_catalog_query' });
        }
      }
      const result = await pool.query(
        'SELECT id, name, category, description, image_url, weight_grams, karat, ' +
        'price_toman, pricing_mode, stock, tag, attributes, ' +
        'mahgold_private.get_public_product_gallery(id) AS gallery_images, created_at::text AS cursor_created_at ' +
        'FROM public.products WHERE is_active = true ' +
        'AND EXISTS (SELECT 1 FROM public.categories c ' +
        'WHERE c.name = public.products.category AND c.is_active = true) ' +
        'AND ($1::text IS NULL OR category = $1) ' +
        'AND ($2::text IS NULL OR position(lower($2) in lower(name)) > 0 ' +
        'OR position(lower($2) in lower(category)) > 0 ' +
        'OR position(lower($2) in lower(COALESCE(description, \'\'))) > 0) ' +
        'AND ($3::timestamptz IS NULL OR ' +
        '($5::text = \'newest\' AND (created_at < $3::timestamptz OR (created_at = $3::timestamptz AND id > $4::uuid))) ' +
        'OR ($5::text = \'oldest\' AND (created_at > $3::timestamptz OR (created_at = $3::timestamptz AND id > $4::uuid)))) ' +
        'AND ($6::text = \'all\' OR COALESCE(stock, 0) > 0) ' +
        'ORDER BY created_at ' + (sort === 'oldest' ? 'ASC' : 'DESC') + ', id ASC LIMIT $7',
        [category, search, cursor ? cursor.created_at : null, cursor ? cursor.id : null, sort, availability, limit + 1]
      );
      const hasMore = result.rows.length > limit;
      const pageRows = hasMore ? result.rows.slice(0, limit) : result.rows;
      const nextCursor = hasMore && pageRows.length
        ? encodeCursor(pageRows[pageRows.length - 1]) : null;
      return res.json({
        ok: true,
        products: pageRows.map(projectPublicProduct),
        limit,
        search_query: search,
        sort,
        availability,
        has_more: hasMore,
        next_cursor: nextCursor
      });
    } catch (error) { return next(error); }
  });

  router.get('/market-quotes/gold-18k', async (_req, res, next) => {
    try {
      const result = await pool.query(
        'SELECT symbol, title, price_toman, source, observed_at, is_live ' +
        'FROM public.market_quotes WHERE symbol = $1 LIMIT 1',
        ['gold_18k']
      );
      const quote = result.rowCount === 1 ? result.rows[0] : null;
      const validation = validateGoldQuote(quote, now());
      if (!validation.ok) {
        return res.status(503).json({ ok: false, error: 'market_quote_unavailable', reason: validation.reason });
      }
      return res.json({ ok: true, quote: validation.quote });
    } catch (error) { return next(error); }
  });

  return router;
}

module.exports = {
  createCatalogRouter, parseLimit, parseSearchQuery, parseSort, parseAvailability, parseCursor, encodeCursor,
  projectPublicProduct, isPositiveWholeToman, ALLOWED_CATEGORIES
};

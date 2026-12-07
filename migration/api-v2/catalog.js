'use strict';

const express = require('express');
const { validateGoldQuote } = require('./pricing');

const ALLOWED_CATEGORIES = Object.freeze(['انگشتر', 'گردنبند', 'دستبند', 'النگو']);
const PUBLIC_PRODUCT_FIELDS = Object.freeze([
  'id', 'name', 'category', 'description', 'image_url', 'weight_grams',
  'karat', 'price_toman', 'stock', 'tag', 'attributes'
]);

function parseLimit(value) {
  if (value === undefined) return 50;
  if (typeof value !== 'string' || !/^\d{1,3}$/.test(value)) return null;
  const parsed = Number(value);
  return parsed >= 1 && parsed <= 100 ? parsed : null;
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
        "AND name IN ('انگشتر','گردنبند','دستبند','النگو') " +
        'ORDER BY sort_order ASC, name ASC, id ASC'
      );
      return res.json({ ok: true, categories: result.rows });
    } catch (error) { return next(error); }
  });

  router.get('/products', async (req, res, next) => {
    const limit = parseLimit(req.query.limit);
    const category = req.query.category === undefined ? null : req.query.category;
    if (limit === null || (category !== null &&
        (typeof category !== 'string' || !ALLOWED_CATEGORIES.includes(category)))) {
      return res.status(400).json({ ok: false, error: 'invalid_catalog_query' });
    }
    try {
      const result = await pool.query(
        'SELECT id, name, category, description, image_url, weight_grams, karat, ' +
        'price_toman, pricing_mode, stock, tag, attributes ' +
        'FROM public.products WHERE is_active = true ' +
        "AND category IN ('انگشتر','گردنبند','دستبند','النگو') " +
        'AND ($1::text IS NULL OR category = $1) ' +
        'ORDER BY created_at DESC, id ASC LIMIT $2',
        [category, limit]
      );
      return res.json({ ok: true, products: result.rows.map(projectPublicProduct), limit });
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
  createCatalogRouter, parseLimit, projectPublicProduct, isPositiveWholeToman,
  ALLOWED_CATEGORIES
};

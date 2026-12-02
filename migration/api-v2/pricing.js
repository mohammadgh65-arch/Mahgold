'use strict';

const JEWELRY_CATEGORIES = new Set([
  'طلای زینتی', 'انگشتر', 'گردنبند', 'دستبند', 'النگو', 'گوشواره',
  'آویز و پلاک', 'زنجیر', 'پابند', 'سرویس طلا', 'نیم ست', 'سایر زیورآلات'
]);

const finiteNonNegative = (value) => Number.isFinite(Number(value)) && Number(value) >= 0;
const finitePositive = (value) => Number.isFinite(Number(value)) && Number(value) > 0;

/**
 * Validates the exact quote freshness/source contract observed in the source DB.
 * now is injectable to keep tests deterministic.
 */
function validateGoldQuote(quote, now = Date.now()) {
  if (!quote || quote.symbol !== 'gold_18k') return { ok: false, reason: 'gold_quote_missing' };
  if (!finitePositive(quote.price_toman)) return { ok: false, reason: 'gold_quote_invalid_price' };

  const observedAt = new Date(quote.observed_at).getTime();
  if (!Number.isFinite(observedAt)) return { ok: false, reason: 'gold_quote_invalid_timestamp' };

  const ageMs = now - observedAt;
  if (ageMs > 5 * 60 * 1000 || ageMs < -60 * 1000) {
    return { ok: false, reason: 'gold_quote_stale' };
  }

  const source = String(quote.source || '').trim().toLowerCase();
  const isManual = source === 'manual';
  if ((isManual && quote.is_live !== false) || (!isManual && quote.is_live !== true)) {
    return { ok: false, reason: 'gold_quote_source_live_mismatch' };
  }

  return { ok: true, quote: { ...quote, observed_at: new Date(observedAt).toISOString() } };
}

/**
 * Pure server-side calculation. The caller must persist the result in the same
 * transaction as the product/quote mutation. No browser-supplied final price is trusted.
 */
function calculateAutoPrice(product, quote, options = {}) {
  const now = options.now ?? Date.now();
  if (!product || !JEWELRY_CATEGORIES.has(product.category)) {
    return { ok: false, reason: 'auto_pricing_jewelry_only' };
  }
  // Fail closed until source-trigger parity is established: never reprice a manual item.
  if (product.pricing_mode !== 'auto') {
    return { ok: false, reason: 'product_not_auto_priced' };
  }
  // These schema fields exist, but their source formula semantics are not yet reconciled.
  // Reject non-default values rather than silently ignoring them.
  if (Number(product.markup_percent ?? 0) !== 0 || Number(product.vat_percent ?? 10) !== 10) {
    return { ok: false, reason: 'unreconciled_pricing_configuration' };
  }

  const weight = Number(product.weight_grams);
  const karat = Number(product.karat);
  const laborValue = Number(product.labor_value);
  const profitPercent = Number(product.seller_profit_percent);
  const commissionPercent = Number(product.commission_percent);
  const laborMode = product.labor_mode;

  if (!finitePositive(weight) || !finitePositive(karat) || karat > 24) {
    return { ok: false, reason: 'invalid_weight_or_karat' };
  }
  if (!['percent', 'per_gram', 'fixed'].includes(laborMode) ||
      !finiteNonNegative(laborValue) ||
      !finiteNonNegative(profitPercent) ||
      !finiteNonNegative(commissionPercent)) {
    return { ok: false, reason: 'invalid_pricing_inputs' };
  }

  const validation = validateGoldQuote(quote, now);
  if (!validation.ok) return validation;

  const goldRate = Number(validation.quote.price_toman);
  const goldValue = weight * goldRate * (karat / 18);
  const labor = laborMode === 'per_gram'
    ? weight * laborValue
    : laborMode === 'fixed'
      ? laborValue
      : goldValue * laborValue / 100;
  const sellerProfit = (goldValue + labor) * profitPercent / 100;
  const commission = (goldValue + labor + sellerProfit) * commissionPercent / 100;
  const vat = (labor + sellerProfit + commission) * 0.10;
  const unroundedTotal = goldValue + labor + sellerProfit + commission + vat;

  if (![goldValue, labor, sellerProfit, commission, vat, unroundedTotal].every(Number.isFinite) ||
      unroundedTotal > Number.MAX_SAFE_INTEGER) {
    return { ok: false, reason: 'calculated_price_out_of_range' };
  }

  return {
    ok: true,
    price_toman: Math.round(unroundedTotal),
    breakdown: {
      gold_rate_toman: goldRate,
      gold_value_toman: goldValue,
      labor_toman: labor,
      seller_profit_toman: sellerProfit,
      commission_toman: commission,
      vat_toman: vat,
      pricing_breakdown: {
        formula_version: 1,
        weight_grams: weight,
        karat,
        labor_mode: laborMode,
        labor_value: laborValue,
        seller_profit_percent: profitPercent,
        commission_percent: commissionPercent,
        vat_percent: 10
      }
    }
  };
}

module.exports = { JEWELRY_CATEGORIES, validateGoldQuote, calculateAutoPrice };

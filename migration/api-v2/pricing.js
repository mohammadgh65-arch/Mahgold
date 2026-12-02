'use strict';

const { Decimal } = require('./decimal');

const JEWELRY_CATEGORIES = new Set([
  'طلای زینتی', 'انگشتر', 'گردنبند', 'دستبند', 'النگو', 'گوشواره',
  'آویز و پلاک', 'زنجیر', 'پابند', 'سرویس طلا', 'نیم ست', 'سایر زیورآلات'
]);

function asDecimal(value) {
  try {
    return Decimal.from(value);
  } catch {
    return null;
  }
}

const finiteNonNegative = (value) => {
  const decimal = asDecimal(value);
  return decimal !== null && decimal.compare(0) >= 0;
};
const finitePositive = (value) => {
  const decimal = asDecimal(value);
  return decimal !== null && decimal.compare(0) > 0;
};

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
 * Pure server-side calculation using fixed-scale BigInt decimal arithmetic.
 * Financial values in breakdown are returned as decimal strings so callers can
 * bind them to PostgreSQL NUMERIC without an IEEE-754 round trip.
 * The caller must persist the result in the same transaction as the mutation.
 */
function calculateAutoPrice(product, quote, options = {}) {
  const now = options.now ?? Date.now();
  if (!product || !JEWELRY_CATEGORIES.has(product.category)) {
    return { ok: false, reason: 'auto_pricing_jewelry_only' };
  }
  if (product.pricing_mode !== 'auto') {
    return { ok: false, reason: 'product_not_auto_priced' };
  }

  const markup = asDecimal(product.markup_percent ?? 0);
  const vatPercent = asDecimal(product.vat_percent ?? 10);
  if (!markup || !vatPercent || markup.compare(0) !== 0 || vatPercent.compare(10) !== 0) {
    return { ok: false, reason: 'unreconciled_pricing_configuration' };
  }

  const weight = asDecimal(product.weight_grams);
  const karat = asDecimal(product.karat);
  const laborValue = asDecimal(product.labor_value);
  const profitPercent = asDecimal(product.seller_profit_percent);
  const commissionPercent = asDecimal(product.commission_percent);
  const laborMode = product.labor_mode;

  if (!weight || !karat || weight.compare(0) <= 0 || karat.compare(0) <= 0 || karat.compare(24) > 0) {
    return { ok: false, reason: 'invalid_weight_or_karat' };
  }
  if (!['percent', 'per_gram', 'fixed'].includes(laborMode) ||
      !laborValue || !profitPercent || !commissionPercent ||
      laborValue.compare(0) < 0 || profitPercent.compare(0) < 0 || commissionPercent.compare(0) < 0) {
    return { ok: false, reason: 'invalid_pricing_inputs' };
  }

  const validation = validateGoldQuote(quote, now);
  if (!validation.ok) return validation;

  try {
    const goldRate = Decimal.from(validation.quote.price_toman);
    const goldValue = weight.mul(goldRate).mul(karat.div(18));
    const labor = laborMode === 'per_gram'
      ? weight.mul(laborValue)
      : laborMode === 'fixed'
        ? laborValue
        : goldValue.mul(laborValue).div(100);
    const sellerProfit = goldValue.add(labor).mul(profitPercent).div(100);
    const commission = goldValue.add(labor).add(sellerProfit).mul(commissionPercent).div(100);
    const vat = labor.add(sellerProfit).add(commission).mul(vatPercent).div(100);
    const unroundedTotal = goldValue.add(labor).add(sellerProfit).add(commission).add(vat);
    const price = unroundedTotal.toSafeIntegerNumber();

    if (price < 0) return { ok: false, reason: 'calculated_price_out_of_range' };

    return {
      ok: true,
      price_toman: price,
      breakdown: {
        gold_rate_toman: goldRate.toString(),
        gold_value_toman: goldValue.toString(),
        labor_toman: labor.toString(),
        seller_profit_toman: sellerProfit.toString(),
        commission_toman: commission.toString(),
        vat_toman: vat.toString(),
        pricing_breakdown: {
          formula_version: 1,
          weight_grams: weight.toString(),
          karat: karat.toString(),
          labor_mode: laborMode,
          labor_value: laborValue.toString(),
          seller_profit_percent: profitPercent.toString(),
          commission_percent: commissionPercent.toString(),
          vat_percent: vatPercent.toString()
        }
      }
    };
  } catch (error) {
    if (error instanceof RangeError) return { ok: false, reason: 'calculated_price_out_of_range' };
    throw error;
  }
}

module.exports = { JEWELRY_CATEGORIES, validateGoldQuote, calculateAutoPrice };

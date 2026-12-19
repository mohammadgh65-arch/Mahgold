'use strict';

const ALLOWED_CATEGORIES = new Set(['انگشتر', 'گردنبند', 'دستبند', 'النگو', 'گوشواره', 'آویز و پلاک', 'زنجیر', 'پابند', 'سرویس طلا', 'سایر زیورآلات']);

function isSafeCategoryName(value) {
  return typeof value === 'string' && value === value.trim() &&
    value.length >= 2 && value.length <= 80 &&
    !/[<>\\u0000-\\u001f\\u007f]/u.test(value);
}

function isSafeCategorySlug(value) {
  return typeof value === 'string' && value.length >= 2 && value.length <= 64 &&
    /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])$/.test(value) && !value.includes('--');
}

class StorefrontApiContractError extends Error {
  constructor(code, message = code) {
    super(message);
    this.name = 'StorefrontApiContractError';
    this.code = code;
  }
}

function requireSuccess(payload, domain) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload.ok !== true) {
    const code = payload && typeof payload.error === 'string'
      ? payload.error
      : 'invalid_' + domain + '_response';
    throw new StorefrontApiContractError(code);
  }
  return payload;
}

function normalizeProductsResponse(payload) {
  const body = requireSuccess(payload, 'products');
  if (!Array.isArray(body.products)) {
    throw new StorefrontApiContractError('invalid_products_response');
  }
  return body.products.map(product => {
    if (!product || typeof product !== 'object' || Array.isArray(product) ||
        (typeof product.id !== 'string' && typeof product.id !== 'number') ||
        typeof product.name !== 'string' ||
        !isSafeCategoryName(product.category)) {
      throw new StorefrontApiContractError('invalid_product_record');
    }
    const pricingMode = ['manual', 'auto'].includes(product.pricing_mode)
      ? product.pricing_mode : 'unknown';
    const price = product.price_toman;
    if (price !== null && price !== undefined &&
        !(typeof price === 'string' && /^\d+$/.test(price)) &&
        !(typeof price === 'number' && Number.isSafeInteger(price) && price >= 0)) {
      throw new StorefrontApiContractError('invalid_product_price');
    }
    return {
      id: String(product.id),
      name: product.name,
      category: product.category,
      description: typeof product.description === 'string' ? product.description : '',
      image_url: typeof product.image_url === 'string' ? product.image_url : null,
      weight_grams: product.weight_grams ?? null,
      karat: product.karat ?? null,
      price_toman: price ?? null,
      stock: product.stock ?? null,
      tag: typeof product.tag === 'string' ? product.tag : null,
      attributes: product.attributes && typeof product.attributes === 'object' &&
        !Array.isArray(product.attributes) ? product.attributes : {},
      pricing_mode: pricingMode,
      pricing_status: typeof product.pricing_status === 'string'
        ? product.pricing_status : 'unverified',
      pricing_verified: product.pricing_verified === true
    };
  });
}

function normalizeCategoriesResponse(payload) {
  const body = requireSuccess(payload, 'categories');
  if (!Array.isArray(body.categories)) {
    throw new StorefrontApiContractError('invalid_categories_response');
  }
  return body.categories.map(category => {
    if (!category || typeof category !== 'object' || Array.isArray(category) ||
        !isSafeCategoryName(category.name) ||
        !isSafeCategorySlug(category.slug)) {
      throw new StorefrontApiContractError('invalid_category_record');
    }
    return {
      id: category.id ?? null,
      name: category.name,
      slug: category.slug,
      description: typeof category.description === 'string' ? category.description : '',
      icon: typeof category.icon === 'string' ? category.icon : null,
      sort_order: Number.isSafeInteger(category.sort_order) ? category.sort_order : 0
    };
  });
}

function normalizeStoreSettingsResponse(payload) {
  const body = requireSuccess(payload, 'store_settings');
  if (body.settings === null) return null;
  const settings = body.settings;
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new StorefrontApiContractError('invalid_store_settings_response');
  }
  return {
    store_name: typeof settings.store_name === 'string' ? settings.store_name : 'مه‌گلد',
    currency: typeof settings.currency === 'string' ? settings.currency : null,
    price_provider_status: typeof settings.price_provider_status === 'string'
      ? settings.price_provider_status : null,
    updated_at: typeof settings.updated_at === 'string' ? settings.updated_at : null
  };
}

function normalizeGoldQuoteResponse(payload) {
  const body = requireSuccess(payload, 'gold_quote');
  const quote = body.quote;
  if (!quote || typeof quote !== 'object' || Array.isArray(quote) ||
      quote.symbol !== 'gold_18k' ||
      !(typeof quote.price_toman === 'string' && /^\d+(?:\.\d+)?$/.test(quote.price_toman)) ||
      !Number.isFinite(Number(quote.price_toman)) || Number(quote.price_toman) <= 0 ||
      typeof quote.observed_at !== 'string' || !Number.isFinite(Date.parse(quote.observed_at)) ||
      quote.is_live !== true) {
    throw new StorefrontApiContractError('market_quote_unavailable');
  }
  return {
    symbol: quote.symbol,
    title: typeof quote.title === 'string' ? quote.title : 'طلای ۱۸ عیار',
    price_toman: quote.price_toman,
    source: typeof quote.source === 'string' ? quote.source : null,
    observed_at: quote.observed_at,
    is_live: true
  };
}

function normalizeSiteContentResponse(payload) {
  const body = requireSuccess(payload, 'site_content');
  if (!body.content || typeof body.content !== 'object' || Array.isArray(body.content)) {
    throw new StorefrontApiContractError('invalid_site_content_response');
  }
  return {
    content: body.content,
    updated_at: typeof body.updated_at === 'string' ? body.updated_at : null
  };
}

module.exports = {
  ALLOWED_CATEGORIES,
  isSafeCategoryName,
  isSafeCategorySlug,
  StorefrontApiContractError,
  normalizeProductsResponse,
  normalizeCategoriesResponse,
  normalizeStoreSettingsResponse,
  normalizeGoldQuoteResponse,
  normalizeSiteContentResponse
};

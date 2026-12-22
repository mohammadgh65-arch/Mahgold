export async function onRequest({ request, env, next }) {
  const url = new URL(request.url);

  const readOnlyPreview = env && env.MAHGOLD_API_PROXY_MODE === 'storefront-readonly';

  // The Preview proxy is intentionally read-only for public storefront data.
  // Keep the existing authenticated admin application on the Stage origin,
  // where its own session, CSRF, and admin API routes remain same-origin.
  if (readOnlyPreview && (
    url.pathname === '/admin' ||
    url.pathname === '/admin/' ||
    url.pathname.startsWith('/admin/') ||
    url.pathname === '/admin-site-content' ||
    url.pathname === '/admin-site-content/'
  )) {
    let adminPath = url.pathname;
    if (adminPath === '/admin' || adminPath === '/admin/') adminPath = '/admin/catalog';
    if (adminPath === '/admin-site-content' || adminPath === '/admin-site-content/') {
      adminPath = '/admin/site-content-editor';
    }
    return Response.redirect(new URL(adminPath + url.search, 'https://stage.mah-gold.ir'), 302);
  }

  if (url.pathname === '/admin-site-content' || url.pathname === '/admin-site-content/') {
    return Response.redirect(new URL('/admin/site-content-editor', url), 302);
  }
  if (url.pathname === '/admin' || url.pathname === '/admin/') {
    return Response.redirect(new URL('/admin/catalog', url), 302);
  }

  const requiresApi = url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/admin/') ||
    url.pathname.startsWith('/media/');

  if (requiresApi) {
    let upstreamSearch = url.search;
    if (readOnlyPreview) {
      const allowedHosts = String(env.MAHGOLD_API_PROXY_ALLOWED_HOST || '')
        .split(',')
        .map(host => host.trim().toLowerCase())
        .filter(Boolean);
      if (!allowedHosts.includes(url.hostname.toLowerCase())) {
        return Response.json(
          { ok: false, error: 'preview_api_host_not_allowed' },
          { status: 403, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      const isProductDetail = /^\/api\/products\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(url.pathname);
      const isPublicPreviewRoute = url.pathname === '/api/categories' ||
        url.pathname === '/api/products' ||
        url.pathname === '/api/site-content' ||
        url.pathname === '/api/market-quotes/gold-18k' ||
        isProductDetail;
      if (request.method !== 'GET' || !isPublicPreviewRoute) {
        return Response.json(
          { ok: false, error: 'preview_api_route_not_allowed' },
          { status: 403, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      if (url.pathname !== '/api/products') {
        // Category and single-product reads have fixed paths. Do not forward
        // incidental query strings to the Stage API.
        upstreamSearch = '';
      } else {
        // Forward only documented public product-list parameters.
        const clean = new URLSearchParams();
        for (const key of ['limit', 'category', 'cursor']) {
          for (const value of url.searchParams.getAll(key)) clean.append(key, value);
        }
        upstreamSearch = clean.toString() ? '?' + clean.toString() : '';
      }
    }

    const configuredOrigin = env && env.MAHGOLD_API_ORIGIN;
    if (!configuredOrigin) {
      return Response.json(
        { ok: false, error: 'independent_api_origin_not_configured' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    let upstreamOrigin;
    try {
      upstreamOrigin = new URL(configuredOrigin);
    } catch (_) {
      return Response.json(
        { ok: false, error: 'independent_api_origin_invalid' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    if (upstreamOrigin.protocol !== 'https:' ||
        upstreamOrigin.username || upstreamOrigin.password ||
        upstreamOrigin.origin === url.origin ||
        (readOnlyPreview && upstreamOrigin.origin !== 'https://stage.mah-gold.ir')) {
      return Response.json(
        { ok: false, error: 'independent_api_origin_invalid' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const upstreamUrl = new URL(url.pathname + upstreamSearch, upstreamOrigin.origin);
    if (readOnlyPreview) {
      const headers = new Headers({ Accept: 'application/json' });
      const upstreamResponse = await fetch(new Request(upstreamUrl, {
        method: 'GET',
        headers,
        redirect: 'manual'
      }));
      const response = new Response(upstreamResponse.body, upstreamResponse);
      response.headers.set('Cache-Control', 'no-store');
      return response;
    }

    return fetch(new Request(upstreamUrl, request));
  }

  return next();
}

export async function onRequest({ request, env, next }) {
  const url = new URL(request.url);

  // Keep the historical content-editor URL working while routing it through
  // the same independent API path as the canonical admin page.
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
    const readOnlyPreview = env && env.MAHGOLD_API_PROXY_MODE === 'storefront-readonly';

    if (readOnlyPreview) {
      // Allow only explicitly listed Preview hostnames. Comma-separated values
      // let the current PR preview and the Shop feature preview coexist.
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

      // This Preview is deliberately limited to the public Shop catalogue.
      // No customer, cart, checkout, admin, media, quote, or mutation routes.
      if (request.method !== 'GET' ||
          !['/api/categories', '/api/products'].includes(url.pathname)) {
        return Response.json(
          { ok: false, error: 'preview_api_route_not_allowed' },
          { status: 403, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      // Categories are a fixed public list and do not accept query parameters.
      // Ignore incidental tracking/browser query strings instead of failing the
      // catalogue bootstrap. Product listing keeps its strict query allow-list.
      if (url.pathname === '/api/products') {
        const allowedQueryKeys = new Set(['limit', 'category', 'cursor']);
        for (const key of url.searchParams.keys()) {
          if (!allowedQueryKeys.has(key)) {
            return Response.json(
              { ok: false, error: 'preview_api_query_not_allowed' },
              { status: 400, headers: { 'Cache-Control': 'no-store' } }
            );
          }
        }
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

    // /api/categories is query-independent; do not propagate incidental query strings.
    const upstreamSearch = readOnlyPreview && url.pathname === '/api/categories' ? '' : url.search;
    const upstreamUrl = new URL(url.pathname + upstreamSearch, upstreamOrigin.origin);
    if (readOnlyPreview) {
      // Public GET only: do not forward browser cookies, Authorization, Origin,
      // CSRF, or any other client-supplied headers to the Stage API.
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

  // The storefront loads site-content-bridge.js directly from its document head.
  // Keep this middleware responsible only for API/admin/media proxying and redirects.
  return next();
}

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
        upstreamOrigin.origin === url.origin) {
      return Response.json(
        { ok: false, error: 'independent_api_origin_invalid' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const upstreamUrl = new URL(url.pathname + url.search, upstreamOrigin.origin);
    return fetch(new Request(upstreamUrl, request));
  }

  const response = await next();
  const isStoreDocument = url.pathname === '/' || url.pathname === '/index.html';
  const contentType = response.headers.get('content-type') || '';
  if (!isStoreDocument || response.status !== 200 || !contentType.includes('text/html')) {
    return response;
  }

  return new HTMLRewriter()
    .on('head', {
      element(element) {
        element.prepend(
          '<script src="/site-content-bridge.js"></script>',
          { html: true }
        );
      }
    })
    .transform(response);
}

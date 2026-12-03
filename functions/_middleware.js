export async function onRequest({ request, next }) {
  const url = new URL(request.url);
  if (url.pathname === '/admin' || url.pathname === '/admin/') {
    return Response.redirect(new URL('/admin/site-content-editor', url), 302);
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
        element.append(
          '<script type="module" src="/site-content-bridge.js"></script>',
          { html: true }
        );
      }
    })
    .transform(response);
}

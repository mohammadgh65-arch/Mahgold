'use strict';

/*
 * Mahgold V102 compatibility adapter.
 * The storefront loads this script synchronously from its document head,
 * before legacy inline storefront code. Cloudflare Pages proxies /api paths;
 * the Stage cPanel API serves this asset and endpoint on the same origin.
 *
 * Only legacy GET /rest/v1/site_content is adapted to PostgREST's expected
 * array shape [{ content }]. Writes and all other Supabase traffic pass
 * through unchanged. No storefront markup, styles or business logic is owned
 * by this adapter.
 */
(() => {
  const LEGACY_PATH = '/rest/v1/site_content';
  const API_PATH = '/api/site-content';
  const nativeFetch = window.fetch.bind(window);
  let contentRequest = null;

  function loadContent() {
    if (!contentRequest) {
      contentRequest = nativeFetch(API_PATH, {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json' }
      }).then(async response => {
        if (!response.ok) throw new Error('independent_site_content_unavailable');
        const payload = await response.json();
        if (!payload || payload.ok !== true || !payload.content ||
            typeof payload.content !== 'object' || Array.isArray(payload.content)) {
          throw new Error('invalid_independent_site_content_response');
        }
        return payload;
      }).catch(error => {
        contentRequest = null;
        throw error;
      });
    }
    return contentRequest;
  }

  window.fetch = function(input, init) {
    let url;
    let method;
    try {
      const request = input instanceof Request ? input : null;
      url = new URL(
        typeof input === 'string' || input instanceof URL ? input : input.url,
        window.location.origin
      );
      method = String((init && init.method) || (request && request.method) || 'GET').toUpperCase();
    } catch (_) {
      return nativeFetch(input, init);
    }

    if (method !== 'GET' || url.pathname !== LEGACY_PATH ||
        !url.hostname.endsWith('.supabase.co')) {
      return nativeFetch(input, init);
    }

    return loadContent().then(payload => {
      const row = { content: payload.content };
      if (payload.updated_at) row.updated_at = payload.updated_at;
      return new Response(JSON.stringify([row]), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store'
        }
      });
    }).catch(() => new Response(
      JSON.stringify([{ message: 'Independent site content is unavailable' }]),
      {
        status: 503,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store'
        }
      }
    ));
  };
})();

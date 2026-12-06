'use strict';

/*
 * Mahgold V102 compatibility bridge.
 *
 * Scope is deliberately narrow:
 * - Adapt only GET /rest/v1/site_content reads from the legacy Supabase URL.
 * - Return the exact PostgREST array shape expected by V102: [{ content }].
 * - Leave every other Supabase request, and every write request, untouched.
 * - Never modify the V102 DOM, styles, categories, products, cart or checkout.
 *
 * Site-content writes are handled by the independent Stage admin API/editor;
 * the legacy V102 Supabase admin write path is intentionally not intercepted.
 */
(() => {
  const API_PATH = '/api/site-content';
  const LEGACY_PATH = '/rest/v1/site_content';
  const nativeFetch = window.fetch.bind(window);
  let contentRequest;

  function getIndependentContent() {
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
        // Permit a later retry after a transient Stage/API failure.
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

    // Only the legacy public site-content GET is bridged. In particular,
    // PATCH/POST/DELETE and all product/order/auth/payment calls pass through.
    if (method !== 'GET' || url.pathname !== LEGACY_PATH ||
        !url.hostname.endsWith('.supabase.co')) {
      return nativeFetch(input, init);
    }

    return getIndependentContent().then(payload => {
      // V102 reads rows[0].content from the PostgREST response.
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
      JSON.stringify([{ message: 'Independent site content is unavailable on Stage' }]),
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

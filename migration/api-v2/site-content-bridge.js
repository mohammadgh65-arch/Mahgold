'use strict';

/*
 * Mahgold V102 compatibility bridge — Stage read adapter.
 * Only GET /rest/v1/site_content is adapted to the independent API.
 * The legacy PostgREST response shape [{ content }] is preserved.
 * All writes and all other Supabase requests pass through unchanged.
 * No storefront DOM, styles, products, cart, checkout or payment code is changed.
 */
(() => {
  const LEGACY_PATH = '/rest/v1/site_content';
  const script = document.currentScript;
  const configuredOrigin = script && script.dataset ? script.dataset.apiOrigin : '';
  let apiOrigin;
  try {
    apiOrigin = new URL(configuredOrigin || window.location.origin).origin;
  } catch (_) {
    apiOrigin = window.location.origin;
  }
  const apiUrl = new URL('/api/site-content', apiOrigin).href;
  const nativeFetch = window.fetch.bind(window);
  let contentRequest = null;

  function getIndependentContent() {
    if (!contentRequest) {
      contentRequest = nativeFetch(apiUrl, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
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

    return getIndependentContent().then(payload => {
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

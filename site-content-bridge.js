'use strict';

/*
 * Mahgold independent-backend compatibility guard.
 * Legacy site-content reads are adapted to the Node API.
 * All other legacy PostgREST/Auth/Storage routes are blocked locally.
 */
(() => {
  const LEGACY_CONTENT_PATH = '/rest/v1/site_content';
  const API_CONTENT_PATH = '/api/site-content';
  const nativeFetch = window.fetch.bind(window);
  let contentRequest = null;

  function blockedResponse(error, status = 410) {
    return Promise.resolve(new Response(JSON.stringify({ ok: false, error }), {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      }
    }));
  }

  function loadContent() {
    if (!contentRequest) {
      contentRequest = nativeFetch(API_CONTENT_PATH, {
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
        try {
          const categoriesResponse = await nativeFetch('/api/categories', {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { Accept: 'application/json' }
          });
          if (categoriesResponse.ok) {
            const categoriesPayload = await categoriesResponse.json();
            if (categoriesPayload && categoriesPayload.ok === true &&
                Array.isArray(categoriesPayload.categories)) {
              const catalogImages = {};
              const publicCategoryNames = [];
              for (const category of categoriesPayload.categories) {
                if (!category || typeof category.name !== 'string' ||
                    category.name !== category.name.trim() || category.name.length < 2 ||
                    category.name.length > 80 || /[<>\\u0000-\\u001f\\u007f]/u.test(category.name)) continue;
                publicCategoryNames.push(category.name);
                if (typeof category.icon === 'string' &&
                    /^\\/media\\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.webp$/i.test(category.icon)) {
                  catalogImages[category.name] = category.icon;
                }
              }
              payload.content.categories = [...new Set(publicCategoryNames)];
              const existingImages = payload.content.categoryImages &&
                typeof payload.content.categoryImages === 'object' &&
                !Array.isArray(payload.content.categoryImages)
                ? payload.content.categoryImages : {};
              payload.content.categoryImages = { ...existingImages, ...catalogImages };
            }
          }
        } catch (_) {
          // A category image failure must not hide valid site content.
        }
        return payload;
      }).catch(error => {
        contentRequest = null;
        throw error;
      });
    }
    return contentRequest;
  }

  window.MAHGOLD_CUSTOMER_AUTH_BRIDGE_ENABLED = true;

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

    if (method === 'GET' && url.pathname === LEGACY_CONTENT_PATH) {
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
    }

    if (/supabase/i.test(url.hostname)) {
      return blockedResponse('external_database_connection_disabled');
    }

    if (url.origin === window.location.origin &&
        /^\/(?:rest\/v1|auth\/v1|storage\/v1)(?:\/|$)/.test(url.pathname)) {
      return blockedResponse('legacy_backend_route_disabled');
    }

    return nativeFetch(input, init);
  };

  document.addEventListener('DOMContentLoaded', () => {
    window.openAdmin = () => window.location.assign('/admin');
  }, { once: true });
})();

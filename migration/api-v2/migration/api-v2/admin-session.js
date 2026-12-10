'use strict';
(() => {
  async function bootstrap() {
    const response = await fetch('/api/admin-auth/csrf', { method:'POST', credentials:'same-origin', headers:{Accept:'application/json'} });
    let body={}; try { body=await response.json(); } catch (_) {}
    if (!response.ok || typeof body.csrfToken!=='string' || !body.csrfToken) {
      const error=new Error(body.error||'admin_session_required'); error.status=response.status; throw error;
    }
    return body;
  }
  window.MahgoldAdminSession=Object.freeze({bootstrap});
})();

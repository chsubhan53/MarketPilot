'use strict';
/* Browser-side API client for the Agent Dashboard. Same function names the dashboard UI always used.
   It never sends a profile id: the server binds this browser session to ONE profile. */
(function () {
  const base = location.pathname.replace(/\/+$/, '');         // /p/<id> (only used to reach the server; the server ignores it for data access)
  let csrf = null;

  function ended() { window.dispatchEvent(new Event('mp-session-ended')); }

  async function raw(method, route, body, headers = {}) {
    if (method !== 'GET' && !csrf) csrf = (await raw('GET', '/api/session')).csrf;
    const init = { method, credentials: 'same-origin', cache: 'no-store', headers: { ...headers } };
    if (method !== 'GET') init.headers['X-MP-CSRF'] = csrf;
    if (body !== undefined) {
      if (body instanceof Blob) init.body = body;
      else { init.body = JSON.stringify(body); init.headers['Content-Type'] = 'application/json'; }
    }
    let res;
    try { res = await fetch(base + route, init); } catch { throw new Error('Cannot reach the MarketPilot Command Center. Is it still running?'); }
    let data = null;
    try { data = await res.json(); } catch { /* no body */ }
    if (res.status === 401 || res.status === 403) { ended(); throw new Error((data && data.error) || 'Session ended.'); }
    if (!res.ok) throw new Error((data && data.error) || `Request failed (${res.status}).`);
    return data;
  }
  const q = encodeURIComponent;

  window.agent = {
    context: () => raw('GET', '/api/context'),
    status: () => raw('GET', '/api/status'),
    listProducts: () => raw('GET', '/api/products'),
    saveProduct: (p) => raw('POST', '/api/products', p),
    deleteProduct: (id) => raw('DELETE', `/api/products/${q(id)}`),
    listListings: () => raw('GET', '/api/listings'),
    generateListing: (productId) => raw('POST', '/api/listings/generate', { productId }),
    updateListing: (id, input) => raw('PUT', `/api/listings/${q(id)}`, input),
    setListingStatus: (id, status) => raw('POST', `/api/listings/${q(id)}/status`, { status }),
    deleteListing: (id) => raw('DELETE', `/api/listings/${q(id)}`),
    copyListing: async (id) => {
      const r = await raw('POST', `/api/listings/${q(id)}/copy`, {});
      if (!r.copied) { try { await navigator.clipboard.writeText(r.text); } catch { /* ignore */ } }
      return true;
    },
    openMarketplace: (id) => raw('POST', `/api/listings/${q(id)}/open-marketplace`, {}),
    listImages: () => raw('GET', '/api/images'),
    removeImage: async (name) => { await raw('DELETE', `/api/images/${q(name)}`); return true; },
    listLogs: () => raw('GET', '/api/logs'),
    saveSettings: (s) => raw('PUT', '/api/settings', s),
    /** Must be called straight from a click so the browser allows the file picker. */
    addImages: () => new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.multiple = true; inp.accept = 'image/png,image/jpeg,image/webp,image/gif';
      inp.addEventListener('cancel', () => resolve({ added: [], skipped: [] }));
      inp.addEventListener('change', async () => {
        const added = [], skipped = [];
        for (const f of inp.files) {
          if (f.size > 15 * 1024 * 1024) { skipped.push(`${f.name} (over 15 MB)`); continue; }
          try { added.push((await raw('POST', '/api/images', f)).name); } catch (e) { skipped.push(`${f.name} (${e.message})`); }
        }
        resolve({ added, skipped });
      });
      inp.click();
    }),
    onState: () => () => {}
  };
})();

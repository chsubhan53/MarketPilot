'use strict';
/**
 * Local MarketPilot web server. Serves each profile's Agent Dashboard to the Chrome profile it belongs to.
 *
 * Security model
 *  - Binds to 127.0.0.1 only. Host header must be 127.0.0.1:<port> or localhost:<port> (blocks DNS rebinding).
 *  - A dashboard is reached through a ONE-TIME launch code (random 256-bit, 60 s, single use) that the Command
 *    Center puts in the URL it opens in that profile's Chrome. Redeeming it creates a server-side session bound to
 *    exactly one profile and sets an HttpOnly, SameSite=Strict cookie scoped to /p/<profileId>.
 *  - The profile id in the URL is never trusted on its own: every request must carry a valid session cookie and the
 *    session's profile must equal the URL's profile. Data access always uses the SESSION's profile id.
 *  - State-changing requests also need the per-session CSRF header and a same-origin Origin.
 *  - Stopping an agent revokes its sessions and codes immediately.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { ID_RE } = require('../main/store');
const { generateListing, CATEGORIES, CONDITIONS } = require('../main/listing');
const { facebookLoginStatus } = require('../main/facebook-cdp');

const MAX_JSON = 1 * 1024 * 1024;
const MAX_TOOL_JSON = 75 * 1024 * 1024;
const MAX_IMAGE = 15 * 1024 * 1024;
const CODE_TTL_MS = 60 * 1000;
const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;
const ASSETS = {
  'base.css': ['shared/base.css', 'text/css'], 'common.js': ['shared/common.js', 'text/javascript'],
  'agent.css': ['agent/agent.css', 'text/css'], 'agent.js': ['agent/agent.js', 'text/javascript'], 'api.js': ['agent/api.js', 'text/javascript']
};
const IMG_TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' };
const sha = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const rand = () => crypto.randomBytes(32).toString('base64url');

async function runFacebookAutomation(port, action, payload = {}) {
  if (!Number.isInteger(Number(port)) || Number(port) < 1 || Number(port) > 65535) {
    throw new HttpError(409, 'Is profile ka dedicated Chrome debugging connection available nahi. V3 Agent ko dedicated profile mein launch karein.');
  }

  const root = path.join(__dirname, '..', '..');
  const worker = path.join(root, 'vendor', 'facebook-automation', 'worker.mjs');
  if (!fs.existsSync(worker)) throw new HttpError(500, 'Facebook automation worker files missing.');

  const timeoutMs = action === 'stats' ? 600000 : (action === 'saveDraftBatch' ? 1800000 : 300000);

  return await new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let finished = false;

    const childEnv = {
      ...process.env,
      FB_MCP_CDP_URL: `http://127.0.0.1:${Number(port)}`
    };
    if (process.versions.electron) childEnv.ELECTRON_RUN_AS_NODE = '1';

    const child = spawn(process.execPath, [worker], {
      cwd: root,
      env: childEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });

    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      child.kill();
      reject(new HttpError(504, 'Facebook automation timeout. Chrome profile ko check karein; Facebook par publish action nahi kiya gaya.'));
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    child.stdout.on('data', chunk => {
      stdout += chunk;
      if (stdout.length > 8 * 1024 * 1024) {
        child.kill();
        if (!finished) {
          finished = true;
          clearTimeout(timer);
          reject(new HttpError(502, 'Facebook worker response too large.'));
        }
      }
    });

    child.stderr.on('data', chunk => {
      if (stderr.length < 12000) stderr += chunk;
    });

    child.once('error', error => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      reject(new HttpError(500, `Facebook worker start nahi ho saka: ${error.message}`));
    });

    child.once('close', code => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);

      let message;
      try { message = JSON.parse(stdout); }
      catch {
        return reject(new HttpError(502, `Facebook worker ka response invalid hai. ${stderr.slice(0, 500)}`));
      }

      if (code !== 0 || !message.ok) {
        return reject(new HttpError(502, message.error || stderr.slice(0, 1000) || 'Facebook automation failed.'));
      }
      resolve(message.result);
    });

    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ action, ...payload }));
  });
}


class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

class AgentServer {
  /**
   * @param {object} deps
   * @param {Store} deps.store
   * @param {(text:string)=>void} [deps.copyText]      clipboard writer (Electron main)
   * @param {(opts)=>Promise<boolean>} [deps.confirm]  native confirmation dialog owned by the Electron main process
   */
  constructor({ store, copyText, confirm }) {
    this.store = store; this.copyText = copyText; this.confirm = confirm;
    this.manager = null; this.server = null; this.port = null;
    this.enabled = new Set();         // profile ids whose agent is running
    this.codes = new Map();           // sha(code) -> { profileId, exp }
    this.sessions = new Map();        // sha(token) -> { profileId, csrf, last }
    this.extensionTokens = new Map(); // sha(token) -> { profileId, created }
    this.extensionQueues = new Map();
    this.extensionStatus = new Map();
    this.webRoot = path.join(__dirname, '..');
    this.dashboardRoot = path.join(__dirname, '..', '..', 'agent-ui', 'dist');
    this.htmlCache = null;
  }
  setManager(m) { this.manager = m; }
  get origin() { return `http://127.0.0.1:${this.port}`; }
  dashboardPrefix(id) { return `${this.origin}/p/${id}/`; }

  // ---------- lifecycle ----------
  start(preferredPort) {
    const listen = (port) => new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => this._handle(req, res));
      srv.requestTimeout = 2100000; srv.headersTimeout = 10000; srv.keepAliveTimeout = 5000;
      srv.once('error', reject);
      srv.listen(port, '127.0.0.1', () => { srv.removeListener('error', reject); resolve(srv); });
    });
    return listen(preferredPort || 0).catch(err => { if (err.code === 'EADDRINUSE' && preferredPort) return listen(0); throw err; })
      .then(srv => { this.server = srv; this.port = srv.address().port; return this.port; });
  }
  stop() { this.sessions.clear(); this.codes.clear(); this.extensionTokens.clear(); this.enabled.clear(); return new Promise(r => { if (!this.server) return r(); this.server.closeAllConnections?.(); this.server.close(() => r()); }); }

  // ---------- agent enable / sessions ----------
  isEnabled(id) { return this.enabled.has(id); }
  enable(id) { this.enabled.add(id); }
  /** Disable: revoke every session and unused launch code of this profile. Chrome data is not touched. */
  disable(id) { this.enabled.delete(id); this.revoke(id); }
  revoke(id) {
    for (const [k, s] of this.sessions) if (s.profileId === id) this.sessions.delete(k);
    for (const [k, c] of this.codes) if (c.profileId === id) this.codes.delete(k);
    for (const [k, t] of this.extensionTokens) if (t.profileId === id) this.extensionTokens.delete(k);
    this.extensionQueues.delete(id);
    this.extensionStatus.delete(id);
  }
  sessionCount(id) { let n = 0; for (const s of this.sessions.values()) if (s.profileId === id) n++; return n; }
  /** URL to open in the profile's Chrome. Valid once, for 60 seconds. */
  issueLaunchUrl(id) {
    if (!ID_RE.test(String(id))) throw new Error('Invalid profile id.');
    if (!this.enabled.has(id)) throw new Error('Agent is not running for this profile.');
    const code = rand();
    this.codes.set(sha(code), { profileId: id, exp: Date.now() + CODE_TTL_MS });
    return `${this.origin}/p/${id}/launch?code=${code}`;
  }

  // ---------- http plumbing ----------
  _baseHeaders(extra = {}) {
    return {
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Frame-Options': 'DENY', 'Cache-Control': 'no-store', ...extra
    };
  }
  _send(res, status, body, type = 'text/plain; charset=utf-8', extra = {}) {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
    res.writeHead(status, this._baseHeaders({ 'Content-Type': type, 'Content-Length': buf.length, ...extra }));
    res.end(buf);
  }
  _json(res, status, obj) { this._send(res, status, JSON.stringify(obj), 'application/json; charset=utf-8'); }
  _hostOk(req) {
    const h = String(req.headers.host || '').toLowerCase();
    return h === `127.0.0.1:${this.port}` || h === `localhost:${this.port}`;
  }
  _cookie(req, name) {
    for (const part of String(req.headers.cookie || '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
    }
    return null;
  }
  _session(req, urlProfileId) {
    const token = this._cookie(req, 'mp_session');
    if (!token) return null;
    const key = sha(token);
    const s = this.sessions.get(key);
    if (!s) return null;
    if (Date.now() - s.last > SESSION_IDLE_MS || !this.enabled.has(s.profileId)) { this.sessions.delete(key); return null; }
    if (s.profileId !== urlProfileId) return null;                 // URL id must equal the id bound to the session
    try { this.store.getProfile(s.profileId); } catch { this.sessions.delete(key); return null; }   // profile was removed
    s.last = Date.now();
    return s;
  }
  /** Reads the body up to `limit`. An oversized body is drained (not buffered) and answered with a clean 413. */
  _readBody(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = []; let size = 0;
      let over = Number(req.headers['content-length'] || 0) > limit;
      req.on('data', (c) => { size += c.length; if (size > limit) over = true; if (!over) chunks.push(c); });
      req.on('end', () => (over ? reject(new HttpError(413, 'Request too large.')) : resolve(Buffer.concat(chunks))));
      req.on('error', reject);
    });
  }
  async _json_body(req, limit = MAX_JSON) {
    const buf = await this._readBody(req, limit);
    if (!buf.length) return {};
    try { return JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON.'); }
  }

  async _handle(req, res) {
    try {
      if (!this._hostOk(req)) return this._send(res, 421, 'Misdirected request.');
      const url = new URL(req.url, this.origin);
      const m = /^\/p\/([^/]+)(\/.*)?$/.exec(url.pathname);
      if (!m || !ID_RE.test(m[1])) return this._send(res, 404, 'Not found.');
      const pid = m[1], rest = m[2] || '/';
      if (rest === '/launch' && req.method === 'GET') return this._launch(req, res, pid, url);
      const assetMatch = /^\/assets\/([\w.-]+)$/.exec(rest);
      if (assetMatch && req.method === 'GET') return this._asset(res, assetMatch[1]);
      // Extension bridge: token is profile-bound; no dashboard cookie or Facebook cookies are used.
      if (rest.startsWith('/extension/')) {
        const supplied = String(req.headers['x-mp-extension-token'] || '');
        const tokenRecord = supplied ? this.extensionTokens.get(sha(supplied)) : null;
        if (!tokenRecord || tokenRecord.profileId !== pid ||
            Date.now() - tokenRecord.created > 30 * 24 * 60 * 60 * 1000) {
          return this._json(res, 401, { error: 'Extension pairing expired or invalid.' });
        }

        if (rest === '/extension/poll' && req.method === 'GET') {
          const queue = this.extensionQueues.get(pid) || [];
          const command = queue.shift() || null;
          this.extensionQueues.set(pid, queue);
          return this._json(res, 200, { ok: true, command });
        }

        if (rest === '/extension/status' && req.method === 'POST') {
          const body = await this._json_body(req, 4096);
          const state = ['logged_in', 'login_required', 'unknown'].includes(body.state)
            ? body.state : 'unknown';
          this.extensionStatus.set(pid, {
            state,
            page: String(body.page || '').slice(0, 120),
            updated: Date.now()
          });
          return this._json(res, 200, { ok: true });
        }

        return this._json(res, 404, { error: 'Unknown extension endpoint.' });
      }

      const session = this._session(req, pid);
      if (rest === '/' && req.method === 'GET') return this._page(res, session);
      if (rest === '/api/session' && req.method === 'GET' && session) return this._json(res, 200, { csrf: session.csrf });
      if (rest.startsWith('/api/')) {
        if (!session) return this._json(res, 401, { error: 'Session ended. Launch the agent again from the MarketPilot Command Center.' });
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          const origin = req.headers.origin;
          if (origin && origin !== this.origin && origin !== `http://localhost:${this.port}`) return this._json(res, 403, { error: 'Cross-origin request blocked.' });
          const site = req.headers['sec-fetch-site'];
          if (site && site !== 'same-origin' && site !== 'none') return this._json(res, 403, { error: 'Cross-site request blocked.' });
          const sent = String(req.headers['x-mp-csrf'] || '');
          const a = Buffer.from(sent), b = Buffer.from(session.csrf);
          if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return this._json(res, 403, { error: 'Missing or invalid CSRF token.' });
        }
        return await this._api(req, res, session.profileId, rest.slice(4), url);   // <- SESSION's profile, never the URL's
      }
      return this._send(res, 404, 'Not found.');
    } catch (err) {
      if (res.headersSent) return res.destroy();
      const status = err.status || 400;
      this._json(res, status, { error: status === 500 ? 'Internal error.' : err.message });
    }
  }

  _launch(req, res, pid, url) {
    const code = url.searchParams.get('code') || '';
    const key = sha(code);
    const rec = this.codes.get(key);
    this.codes.delete(key);                                       // single use, valid or not
    if (!rec || rec.exp < Date.now() || rec.profileId !== pid || !this.enabled.has(pid)) {
      return this._send(res, 403, this._msgPage('This link is not valid any more', 'Open the dashboard again from the MarketPilot Command Center.'), 'text/html; charset=utf-8');
    }
    const token = rand();
    this.sessions.set(sha(token), { profileId: pid, csrf: rand(), last: Date.now() });
    res.writeHead(302, this._baseHeaders({
      Location: `/p/${pid}/`,
      'Set-Cookie': `mp_session=${token}; Path=/p/${pid}; HttpOnly; SameSite=Strict`
    }));
    res.end();
  }

  _csp() { return "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'"; }
  _msgPage(title, text) {
    const esc = (v) => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    return `<!doctype html><meta charset="utf-8"><title>MarketPilot</title><body style="font-family:Segoe UI,Arial;background:#080d1c;color:#e8ecfb;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center;max-width:460px"><h2>${esc(title)}</h2><p style="color:#8e9bc0">${esc(text)}</p></div></body>`;
  }
  _page(res, session) {
    if (!session) return this._send(res, 401, this._msgPage('Dashboard locked', 'This dashboard can only be opened from the MarketPilot Command Center ("Launch Agent" / "Open Dashboard") inside the Chrome profile it belongs to.'), 'text/html; charset=utf-8', { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" });
    if (!this.htmlCache) this.htmlCache = fs.readFileSync(path.join(this.dashboardRoot, 'index.html'));
    this._send(res, 200, this.htmlCache, 'text/html; charset=utf-8', { 'Content-Security-Policy': this._csp() });
  }
  _asset(res, name) {
    if (!/^[\w.-]+$/.test(name) || name !== path.basename(name)) {
      return this._send(res, 404, 'Not found.');
    }

    // Backward-compatible fixed whitelist for the original V3 dashboard.
    const legacy = Object.prototype.hasOwnProperty.call(ASSETS, name) ? ASSETS[name] : null;
    if (legacy) {
      const file = path.resolve(this.webRoot, legacy[0]);
      if (!file.startsWith(path.resolve(this.webRoot) + path.sep) || !fs.existsSync(file)) {
        return this._send(res, 404, 'Not found.');
      }
      return this._send(res, 200, fs.readFileSync(file), `${legacy[1]}; charset=utf-8`);
    }

    // React production assets: only files actually present in the build folder.
    const root = path.resolve(this.dashboardRoot, 'assets');
    const file = path.resolve(root, name);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      return this._send(res, 404, 'Not found.');
    }

    const types = {
      '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
      '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
      '.woff': 'font/woff', '.woff2': 'font/woff2'
    };
    const type = types[path.extname(name).toLowerCase()];
    if (!type) return this._send(res, 404, 'Not found.');
    return this._send(res, 200, fs.readFileSync(file), `${type}; charset=utf-8`);
  }
  // ---------- API (everything below is bound to pid = the session's profile) ----------
  async _api(req, res, pid, route, url) {
    const store = this.store, M = req.method;
    const ok = (data) => this._json(res, 200, data);
    let m;

    // Secure pairing: token is bound to the dashboard session profile.
    if (route === '/extension/pair' && M === 'POST') {
      await this._json_body(req, 4096);
      const token = rand();
      this.extensionTokens.set(sha(token), {
        profileId: pid,
        created: Date.now()
      });
      return ok({ paired: true, profileId: pid, token });
    }
    if (route === '/extension/status' && M === 'GET') {
      return ok(this.extensionStatus.get(pid) || { state: 'unknown', updated: 0 });
    }
    if (route === '/context' && M === 'GET') return ok({ status: await this.manager.status(pid), settings: store.getSettings(pid), categories: CATEGORIES, conditions: CONDITIONS });
    if (route === '/status' && M === 'GET') return ok(await this.manager.status(pid));

    if (route === '/tool' && M === 'POST') {
      const body = await this._json_body(req, MAX_TOOL_JSON);
      const name = String(body.name || '');
      const args = body.arguments || {};
      const result = (text) => ({ content: [{ type: 'text', text }] });

      if (name === 'fb_login_status') {
        const port = this.manager.getDebugPort(pid);
        const loggedIn = await facebookLoginStatus(port);
        return ok(result(`logged_in: ${loggedIn}`));
      }

      if (name === 'fb_login') {
        const port = this.manager.getDebugPort(pid);
        if (port) {
          const loggedIn = await facebookLoginStatus(port);
          if (loggedIn) return ok(result('already_logged_in: Facebook login is active in this profile.'));
        }
        await this.manager.openUrl(pid, 'https://www.facebook.com/login');
        return ok(result('pending: Facebook login page opened in this profile. Sign in there, then use Check connection.'));
      }

      if (name === 'facebook_seller_hub_stats' ||
          name === 'marketplace_save_draft' ||
          name === 'marketplace_save_drafts_batch') {

        const port = this.manager.getDebugPort(pid);
        if (!port) {
          throw new HttpError(409, 'Is profile ka dedicated Chrome debugging connection available nahi. V3 mein dedicated Chrome profile launch karein; default Chrome profile automation ke liye supported nahi.');
        }

        if (name === 'facebook_seller_hub_stats') {
          const stats = await runFacebookAutomation(port, 'stats');
          return ok(result(JSON.stringify(stats, null, 2)));
        }

        const required = ['title', 'price', 'description', 'category', 'condition'];
        for (const key of required) {
          if (args[key] === undefined || String(args[key]).trim() === '') {
            throw new HttpError(400, `${key} required hai.`);
          }
        }

        if (!Array.isArray(args.photos) || args.photos.length < 1 || args.photos.length > 10) {
          throw new HttpError(400, '1 se 10 product photos required hain.');
        }

        let totalBytes = 0;
        for (const photo of args.photos) {
          const match = /^data:image\/(?:jpeg|png|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(photo?.data || '');
          if (!match) throw new HttpError(400, `Invalid photo data: ${photo?.name || 'photo'}`);
          const bytes = Buffer.from(match[1], 'base64').length;
          if (bytes > 5 * 1024 * 1024) throw new HttpError(400, 'Har photo maximum 5 MB honi chahiye.');
          totalBytes += bytes;
        }
        if (totalBytes > 50 * 1024 * 1024) throw new HttpError(400, 'Total photos 50 MB se zyada nahi ho sakti.');

        const input = {
          title: String(args.title).trim(),
          price: args.price,
          description: String(args.description).trim(),
          category: String(args.category),
          condition: String(args.condition),
          photos: args.photos
        };

        if (name === 'marketplace_save_drafts_batch') {
          const quantity = Number(args.quantity);
          if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
            throw new HttpError(400, 'Quantity 1 se 100 ke darmiyan honi chahiye.');
          }
          const batch = await runFacebookAutomation(port, 'saveDraftBatch', { input, quantity });
          return ok(result(JSON.stringify(batch, null, 2)));
        }

        const saved = await runFacebookAutomation(port, 'saveDraft', { input });
        return ok(result(saved.message || 'Save Draft action completed. Facebook Drafts section mein verify karein.'));
      }
      throw new HttpError(400, 'Unknown Facebook tool.');
    }
    if (route === '/products' && M === 'GET') return ok(store.listProducts(pid));
    if (route === '/products' && M === 'POST') return ok(store.saveProduct(pid, await this._json_body(req)));
    if ((m = /^\/products\/([\w-]+)$/.exec(route)) && M === 'DELETE') { store.deleteProduct(pid, m[1]); return ok({ deleted: true }); }

    if (route === '/listings' && M === 'GET') return ok(store.listListings(pid));
    if (route === '/listings/generate' && M === 'POST') {
      const body = await this._json_body(req);
      const product = store.listProducts(pid).find(p => p.id === body.productId);
      if (!product) throw new HttpError(404, 'Product not found.');
      return ok(store.createListing(pid, generateListing(product, store.getSettings(pid))));
    }
    if ((m = /^\/listings\/([\w-]+)$/.exec(route))) {
      if (M === 'PUT') return ok(store.updateListing(pid, m[1], await this._json_body(req)));
      if (M === 'DELETE') { store.deleteListing(pid, m[1]); return ok({ deleted: true }); }
    }
    if ((m = /^\/listings\/([\w-]+)\/status$/.exec(route)) && M === 'POST') return ok(store.setListingStatus(pid, m[1], (await this._json_body(req)).status));
    if ((m = /^\/listings\/([\w-]+)\/copy$/.exec(route)) && M === 'POST') {
      const l = store.listListings(pid).find(x => x.id === m[1]);
      if (!l) throw new HttpError(404, 'Listing not found.');
      if (this.copyText) this.copyText(`${l.title}\n\nPrice: ${l.price}\n\n${l.description}`);
      store.appendLog(pid, 'info', `Listing "${l.title}" copied to clipboard.`);
      return ok({ copied: !!this.copyText, text: `${l.title}\n\nPrice: ${l.price}\n\n${l.description}` });
    }
    if ((m = /^\/listings\/([\w-]+)\/open-marketplace$/.exec(route)) && M === 'POST') {
      const l = store.listListings(pid).find(x => x.id === m[1]);
      if (!l) throw new HttpError(404, 'Listing not found.');
      if (l.status !== 'Approved') throw new HttpError(400, 'Only Approved listings can be taken to Marketplace.');
      // Confirmation is a native dialog owned by the Electron main process - page JavaScript cannot click it.
      const yes = this.confirm && await this.confirm({
        message: `Open Facebook Marketplace "Create listing" for "${l.title}"?`,
        detail: `Profile: ${store.getProfile(pid).name}\n\nMarketPilot only opens the page in this profile's Chrome and copies the listing text to your clipboard. It does not fill in or submit anything - you review and publish it yourself on Facebook.`,
        confirmLabel: 'Open Marketplace'
      });
      if (!yes) return ok({ opened: false });
      if (this.copyText) this.copyText(`${l.title}\n\nPrice: ${l.price}\n\n${l.description}`);
      await this.manager.openUrl(pid, 'https://www.facebook.com/marketplace/create/item');
      store.appendLog(pid, 'info', `User approved opening Marketplace create page for "${l.title}".`);
      return ok({ opened: true });
    }

    if (route === '/images' && M === 'GET') {
      return ok(store.listImages(pid).map(i => ({ ...i, url: `/p/${pid}/api/images/file/${encodeURIComponent(i.name)}` })));
    }
    if (route === '/images' && M === 'POST') return ok({ name: store.addImageBuffer(pid, await this._readBody(req, MAX_IMAGE)) });
    if ((m = /^\/images\/file\/([^/]+)$/.exec(route)) && (M === 'GET' || M === 'HEAD')) {
      let name; try { name = decodeURIComponent(m[1]); } catch { throw new HttpError(400, 'Bad name.'); }
      const type = IMG_TYPES[path.extname(name).toLowerCase()];
      if (!type || name !== path.basename(name)) throw new HttpError(404, 'Image not found.');
      let file; try { file = store.imagePath(pid, name); } catch { throw new HttpError(404, 'Image not found.'); }
      return this._send(res, 200, fs.readFileSync(file), type);
    }
    if ((m = /^\/images\/([^/]+)$/.exec(route)) && M === 'DELETE') { store.removeImage(pid, decodeURIComponent(m[1])); return ok({ deleted: true }); }

    if (route === '/logs' && M === 'GET') return ok(store.readLogs(pid, 300));
    if (route === '/settings' && M === 'PUT') {
      const body = await this._json_body(req);
      if (body.name !== undefined) { store.renameProfile(pid, body.name); }
      return ok(store.saveSettings(pid, body));
    }
    throw new HttpError(404, 'Unknown API route.');
  }
}

module.exports = { AgentServer, MAX_IMAGE };








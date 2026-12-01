'use strict';
/* Dashboard server: authentication, profile binding, CSRF, isolation. Uses a real HTTP server on 127.0.0.1. */
const test = require('node:test'), assert = require('node:assert/strict');
const http = require('http'), net = require('net'), fs = require('fs'), path = require('path');
const { Store } = require('../src/main/store');
const { AgentServer } = require('../src/server/server');
const { tmp } = require('./helpers');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

function request(port, method, p, { cookie, headers = {}, body, host } = {}) {
  return new Promise((resolve, reject) => {
    const h = { ...headers };
    if (host) h.Host = host;
    if (cookie) h.Cookie = cookie;
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: h }, res => {
      const chunks = []; res.on('data', c => chunks.push(c));
      res.on('end', () => { const raw = Buffer.concat(chunks); let json = null; try { json = JSON.parse(raw.toString()); } catch { /* not json */ } resolve({ status: res.statusCode, headers: res.headers, raw, text: raw.toString(), json }); });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

async function setup() {
  const store = new Store(tmp());
  const server = new AgentServer({ store, copyText: () => {}, confirm: async () => true });
  await server.start(0);
  const calls = [];
  server.setManager({
    status: async (id) => ({ ...store.getProfile(id), agent: { running: true }, chrome: { state: 'running' }, counts: store.counts(id), health: { level: 'ok', label: 'Healthy' } }),
    openUrl: async (id, url) => { calls.push([id, url]); return { opened: true }; }
  });
  const a = store.createNewProfile('A'), b = store.createNewProfile('B');
  server.enable(a.id); server.enable(b.id);
  const login = async (id) => {
    const url = new URL(server.issueLaunchUrl(id));
    const r = await request(server.port, 'GET', url.pathname + url.search);
    assert.equal(r.status, 302, 'launch code redeemed');
    const cookie = r.headers['set-cookie'][0].split(';')[0];
    const s = await request(server.port, 'GET', `/p/${id}/api/session`, { cookie });
    return { cookie, csrf: s.json.csrf, r };
  };
  const post = (s, id, route, obj, extra = {}) => request(server.port, 'POST', `/p/${id}/api${route}`, { cookie: s.cookie, headers: { 'X-MP-CSRF': s.csrf, 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(obj) });
  const get = (s, id, route) => request(server.port, 'GET', `/p/${id}/api${route}`, { cookie: s.cookie });
  return { store, server, a, b, login, post, get, calls };
}

test('server listens on 127.0.0.1 only', async () => {
  const { server } = await setup();
  assert.equal(server.server.address().address, '127.0.0.1');
  assert.match(server.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  await server.stop();
});

test('falls back to a free port when the preferred port is busy', async () => {
  const blocker = net.createServer(); await new Promise(r => blocker.listen(0, '127.0.0.1', r));
  const busy = blocker.address().port;
  const server = new AgentServer({ store: new Store(tmp()) });
  const port = await server.start(busy);
  assert.notEqual(port, busy); assert.ok(port > 0);
  await server.stop(); blocker.close();
});

test('no session: dashboard page, API and images are locked', async () => {
  const { server, a } = await setup();
  const page = await request(server.port, 'GET', `/p/${a.id}/`);
  assert.equal(page.status, 401); assert.match(page.text, /locked/i);
  assert.equal((await request(server.port, 'GET', `/p/${a.id}/api/context`)).status, 401);
  assert.equal((await request(server.port, 'GET', `/p/${a.id}/api/products`)).status, 401);
  assert.equal((await request(server.port, 'GET', `/p/${a.id}/api/images/file/x.png`)).status, 401);
  assert.equal((await request(server.port, 'GET', `/`)).status, 404);
  assert.equal((await request(server.port, 'GET', `/p/not-an-id/`)).status, 404);
  await server.stop();
});

test('launch code is single-use, expires, and only works for its own profile', async () => {
  const { server, a, b } = await setup();
  const u = new URL(server.issueLaunchUrl(a.id));
  assert.equal((await request(server.port, 'GET', u.pathname + u.search)).status, 302);
  assert.equal((await request(server.port, 'GET', u.pathname + u.search)).status, 403, 'second use rejected');
  const u2 = new URL(server.issueLaunchUrl(a.id));
  const wrongPath = `/p/${b.id}/launch${u2.search}`;
  assert.equal((await request(server.port, 'GET', wrongPath)).status, 403, 'A code on B path rejected');
  assert.equal((await request(server.port, 'GET', u2.pathname + u2.search)).status, 403, 'and the code is burned after the failed attempt');
  const u3 = new URL(server.issueLaunchUrl(a.id));
  for (const c of server.codes.values()) c.exp = Date.now() - 1;
  assert.equal((await request(server.port, 'GET', u3.pathname + u3.search)).status, 403, 'expired');
  assert.equal((await request(server.port, 'GET', `/p/${a.id}/launch?code=guess`)).status, 403);
  await server.stop();
});

test('session cookie is HttpOnly + SameSite=Strict + scoped to one profile path', async () => {
  const { login, a, server } = await setup();
  const { r } = await login(a.id);
  const c = r.headers['set-cookie'][0];
  assert.match(c, /HttpOnly/); assert.match(c, /SameSite=Strict/); assert.ok(c.includes(`Path=/p/${a.id}`));
  assert.equal(r.headers.location, `/p/${a.id}/`);
  await server.stop();
});

test('session is bound to its profile: A cannot read or write B, even by changing the URL id', async () => {
  const { store, server, a, b, login, post, get } = await setup();
  const sa = await login(a.id), sb = await login(b.id);
  assert.equal((await post(sa, a.id, '/products', { name: 'Bike A', price: 10 })).status, 200);
  assert.equal((await post(sb, b.id, '/products', { name: 'Chair B', price: 5 })).status, 200);
  assert.deepEqual((await get(sa, a.id, '/products')).json.map(p => p.name), ['Bike A']);
  assert.deepEqual((await get(sb, b.id, '/products')).json.map(p => p.name), ['Chair B']);
  // A's cookie against B's URL -> rejected; nothing of B is returned
  for (const route of ['/context', '/products', '/listings', '/images', '/logs', '/status']) {
    const r = await get(sa, b.id, route);
    assert.equal(r.status, 401, `A -> B ${route}`);
    assert.ok(!/Chair B/.test(r.text));
  }
  assert.equal((await post(sa, b.id, '/products', { name: 'Evil', price: 1 })).status, 401);
  assert.equal(store.listProducts(b.id).length, 1);
  // profile id smuggled in body / query is ignored: data still comes from the session's profile
  const r = await post(sa, a.id, '/products', { name: 'Smuggle', price: 1, profileId: b.id, id: undefined });
  assert.equal(r.status, 200); assert.equal(store.listProducts(b.id).length, 1); assert.equal(store.listProducts(a.id).length, 2);
  assert.equal((await request(server.port, 'GET', `/p/${a.id}/api/products?profileId=${b.id}`, { cookie: sa.cookie })).json.length, 2);
  // listings / settings / logs / images stay separate too
  const prodA = store.listProducts(a.id)[0];
  assert.equal((await post(sa, a.id, '/listings/generate', { productId: prodA.id })).status, 200);
  assert.equal((await get(sb, b.id, '/listings')).json.length, 0);
  assert.equal((await post(sb, b.id, '/listings/generate', { productId: prodA.id })).status, 404, 'B cannot use A product id');
  const put = (s, id, obj) => request(server.port, 'PUT', `/p/${id}/api/settings`, { cookie: s.cookie, headers: { 'X-MP-CSRF': s.csrf, 'Content-Type': 'application/json' }, body: JSON.stringify(obj) });
  await put(sa, a.id, { currency: 'GBP', maxListings: 5 });
  assert.equal((await get(sb, b.id, '/context')).json.settings.currency, 'USD');
  assert.ok((await get(sb, b.id, '/logs')).json.every(l => !/Bike A/.test(l.message)));
  await server.stop();
});

test('A cannot fetch B images, and image names cannot traverse', async () => {
  const { server, a, b, login, get, store } = await setup();
  const sa = await login(a.id), sb = await login(b.id);
  const up = await request(server.port, 'POST', `/p/${a.id}/api/images?name=x.png`, { cookie: sa.cookie, headers: { 'X-MP-CSRF': sa.csrf }, body: PNG });
  assert.equal(up.status, 200); const name = up.json.name; assert.match(name, /\.png$/);
  const img = await get(sa, a.id, `/images/file/${name}`);
  assert.equal(img.status, 200); assert.equal(img.headers['content-type'], 'image/png'); assert.equal(img.headers['x-content-type-options'], 'nosniff');
  assert.equal((await get(sb, b.id, `/images/file/${name}`)).status, 404, 'B session cannot see A image');
  assert.equal((await get(sa, b.id, `/images/file/${name}`)).status, 401);
  for (const bad of ['..%2F..%2Fprofiles.json', '..%5C..%5Cprofiles.json', '%2e%2e%2fconfig.json', 'a%00.png']) {
    assert.ok([400, 404].includes((await get(sa, a.id, `/images/file/${bad}`)).status), bad);
  }
  assert.equal(store.listImages(b.id).length, 0);
  await server.stop();
});

test('image upload validates content (magic bytes) and size', async () => {
  const { server, a, login } = await setup();
  const s = await login(a.id);
  const up = (buf) => request(server.port, 'POST', `/p/${a.id}/api/images`, { cookie: s.cookie, headers: { 'X-MP-CSRF': s.csrf }, body: buf });
  assert.equal((await up(Buffer.from('<script>alert(1)</script>'))).status, 400);
  assert.equal((await up(Buffer.from('MZ-this-is-an-exe.png'))).status, 400);
  assert.equal((await up(Buffer.alloc(0))).status, 400);
  assert.equal((await up(Buffer.concat([PNG, Buffer.alloc(16 * 1024 * 1024)]))).status, 413);
  assert.equal((await up(PNG)).status, 200);
  await server.stop();
});

test('CSRF, cross-origin and cross-site writes are rejected; wrong Host header is rejected', async () => {
  const { server, a, login, store } = await setup();
  const s = await login(a.id);
  const body = JSON.stringify({ name: 'X', price: 1 });
  const w = (headers) => request(server.port, 'POST', `/p/${a.id}/api/products`, { cookie: s.cookie, headers: { 'Content-Type': 'application/json', ...headers }, body });
  assert.equal((await w({})).status, 403, 'no csrf header');
  assert.equal((await w({ 'X-MP-CSRF': 'wrong-token-value' })).status, 403);
  assert.equal((await w({ 'X-MP-CSRF': s.csrf, Origin: 'https://evil.example' })).status, 403);
  assert.equal((await w({ 'X-MP-CSRF': s.csrf, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal(store.listProducts(a.id).length, 0);
  assert.equal((await w({ 'X-MP-CSRF': s.csrf, Origin: server.origin, 'Sec-Fetch-Site': 'same-origin' })).status, 200);
  const rebind = await request(server.port, 'GET', `/p/${a.id}/api/context`, { cookie: s.cookie, host: 'evil.example.com' });
  assert.equal(rebind.status, 421, 'DNS-rebinding style Host rejected');
  await server.stop();
});

test('Stop Agent / removing a profile / agent disabled end the session immediately', async () => {
  const { server, store, a, b, login, get } = await setup();
  const sa = await login(a.id), sb = await login(b.id);
  assert.equal((await get(sa, a.id, '/products')).status, 200);
  server.disable(a.id);
  assert.equal((await get(sa, a.id, '/products')).status, 401);
  assert.equal((await get(sb, b.id, '/products')).status, 200, 'other profile unaffected');
  store.removeProfile(b.id);
  assert.equal((await get(sb, b.id, '/products')).status, 401, 'removed profile session dead');
  await server.stop();
});

test('static assets are a fixed whitelist; dashboard page has strict CSP and security headers', async () => {
  const { server, a, login } = await setup();
  const s = await login(a.id);
  for (const f of ['base.css', 'common.js', 'agent.css', 'agent.js', 'api.js']) assert.equal((await request(server.port, 'GET', `/p/${a.id}/assets/${f}`)).status, 200, f);
  for (const bad of ['../../main.js', 'store.js', '%2e%2e%2fmain.js', 'index.html', 'a%00b']) assert.equal((await request(server.port, 'GET', `/p/${a.id}/assets/${bad}`)).status, 404, bad);
  const page = await request(server.port, 'GET', `/p/${a.id}/`, { cookie: s.cookie });
  assert.equal(page.status, 200);
  const csp = page.headers['content-security-policy'];
  assert.match(csp, /default-src 'none'/); assert.match(csp, /frame-ancestors 'none'/); assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
  assert.equal(page.headers['x-frame-options'], 'DENY'); assert.equal(page.headers['cache-control'], 'no-store');
  assert.ok(!page.text.includes(a.userDataDir), 'page does not embed local paths');
  await server.stop();
});

test('oversized JSON is rejected', async () => {
  const { server, a, login } = await setup();
  const s = await login(a.id);
  const r = await request(server.port, 'POST', `/p/${a.id}/api/products`, { cookie: s.cookie, headers: { 'X-MP-CSRF': s.csrf, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'x', price: 1, description: 'y'.repeat(2 * 1024 * 1024) }) });
  assert.equal(r.status, 413);
  await server.stop();
});

test('listing workflow over HTTP; Marketplace needs Approved status and native confirmation', async () => {
  const { server, store, a, login, post, get, calls } = await setup();
  const s = await login(a.id);
  const prod = (await post(s, a.id, '/products', { name: 'Bike', price: 100 })).json;
  const l = (await post(s, a.id, '/listings/generate', { productId: prod.id })).json;
  assert.equal(l.status, 'Needs Review');
  assert.equal((await post(s, a.id, `/listings/${l.id}/open-marketplace`, {})).status, 400, 'not approved');
  assert.equal((await post(s, a.id, `/listings/${l.id}/status`, { status: 'Approved' })).status, 400, 'cannot skip Draft Ready');
  assert.equal((await post(s, a.id, `/listings/${l.id}/status`, { status: 'Draft Ready' })).json.status, 'Draft Ready');
  assert.equal((await post(s, a.id, `/listings/${l.id}/status`, { status: 'Approved' })).json.status, 'Approved');
  server.confirm = async () => false;
  assert.equal((await post(s, a.id, `/listings/${l.id}/open-marketplace`, {})).json.opened, false);
  assert.equal(calls.length, 0, 'declined confirmation: nothing opened');
  server.confirm = null;
  assert.equal((await post(s, a.id, `/listings/${l.id}/open-marketplace`, {})).json.opened, false, 'no confirm dialog available: refuse');
  server.confirm = async () => true;
  assert.equal((await post(s, a.id, `/listings/${l.id}/open-marketplace`, {})).json.opened, true);
  assert.deepEqual(calls, [[a.id, 'https://www.facebook.com/marketplace/create/item']]);
  const edit = await request(server.port, 'PUT', `/p/${a.id}/api/listings/${l.id}`, { cookie: s.cookie, headers: { 'X-MP-CSRF': s.csrf, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'New title' }) });
  assert.equal(edit.json.status, 'Needs Review');
  await server.stop();
});

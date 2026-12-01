'use strict';
/* Static checks that need no Electron: IPC wiring, security flags, CSP, no inline scripts/styles. */
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const channelsIn = (src, re) => [...src.matchAll(re)].map(m => m[1]);

test('every preload channel has a handler in main.js (and vice versa)', () => {
  const handlers = new Set(channelsIn(read('main.js'), /handle\('([^']+)'/g));
  const used = new Set(channelsIn(read('preload.js'), /call\('([^']+)'/g));
  for (const c of used) assert.ok(handlers.has(c), `no handler for ${c}`);
  for (const c of handlers) assert.ok(used.has(c), `handler without preload entry: ${c}`);
});

test('renderer only calls functions the preload exposes', () => {
  const pm = new Set(channelsIn(read('preload.js'), /^\s{2}(\w+):/gm));
  for (const f of channelsIn(read('src/renderer/app.js'), /window\.mp\.(\w+)/g)) assert.ok(pm.has(f), `mp.${f} missing in preload.js`);
});

test('NO Electron BrowserWindow exists for agents: exactly one window (the Command Center)', () => {
  const m = read('main.js');
  assert.equal((m.match(/new BrowserWindow\(/g) || []).length, 1);
  assert.doesNotMatch(m, /agentWindows|agentSenders|preload-agent|agent\.html|openAgentWindow|persist:agent/);
  assert.equal(fs.existsSync(path.join(root, 'preload-agent.js')), false);
  assert.doesNotMatch(read('src/main/agents.js'), /BrowserWindow|openWindow/);
});

test('dashboard browser code uses only its HTTP API (no Node/Electron access) and every call exists in api.js', () => {
  const api = read('src/agent/api.js'), ui = read('src/agent/agent.js');
  assert.doesNotMatch(api + ui, /require\(|ipcRenderer|electron|process\./);
  const exposed = new Set(channelsIn(api, /^\s{4}(\w+):/gm));
  for (const f of channelsIn(ui, /window\.agent\.(\w+)/g)) assert.ok(exposed.has(f), `agent.${f} missing in api.js`);
  assert.doesNotMatch(api, /profileId|profile_id/, 'browser code never sends a profile id');
});

test('server binds to 127.0.0.1 only and never to 0.0.0.0 / ::', () => {
  const src = read('src/server/server.js');
  assert.match(src, /listen\(port, '127\.0\.0\.1'/);
  assert.doesNotMatch(src, /0\.0\.0\.0|'::'|listen\(\s*port\s*\)/);
});

test('agent.html only references assets the server whitelists', () => {
  const html = read('src/agent/agent.html'), srv = read('src/server/server.js');
  for (const a of [...html.matchAll(/(?:src|href)="assets\/([\w.-]+)"/g)].map(m => m[1])) assert.ok(srv.includes(`'${a}':`), a);
});

test('windows use contextIsolation, no nodeIntegration, sandbox', () => {
  const m = read('main.js');
  assert.match(m, /contextIsolation: true/); assert.match(m, /nodeIntegration: false/); assert.match(m, /sandbox: true/);
  assert.doesNotMatch(m, /nodeIntegration: true|contextIsolation: false|webviewTag|enableRemoteModule/);
});

test('HTML pages have a strict CSP and no inline script/style', () => {
  for (const f of ['src/renderer/index.html', 'src/agent/agent.html']) {
    const h = read(f);
    assert.match(h, /Content-Security-Policy/); assert.doesNotMatch(h, /unsafe-inline|unsafe-eval/);
    assert.doesNotMatch(h, /<script>[^<]|style="|onclick=/);
  }
  for (const f of ['src/renderer/app.js', 'src/agent/agent.js']) assert.doesNotMatch(read(f), /\sstyle="|\sonclick=|innerHTML\s*=\s*[^;]*\+\s*\w+\.value/);
});

test('renderers never use prompt() (unsupported in Electron)', () => {
  for (const f of ['src/renderer/app.js', 'src/agent/agent.js']) assert.doesNotMatch(read(f), /[^.\w]prompt\(/);
});

test('no secrets / browser data patterns are tracked: .gitignore covers them', () => {
  const g = read('.gitignore');
  for (const p of ['node_modules/', 'profiles/', 'Cookies', 'Login Data', '.env', 'dist/']) assert.ok(g.includes(p), p);
});

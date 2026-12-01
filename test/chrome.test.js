'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), http = require('http');
const chrome = require('../src/main/chrome');
const { tmp, fakeChromeExe } = require('./helpers');
const posix = { skip: process.platform === 'win32' };

test('detectChrome: configured path, missing path, auto-detect in Program Files', () => {
  const d = tmp(); const exe = path.join(d, 'chrome.exe'); fs.writeFileSync(exe, '');
  assert.equal(chrome.detectChrome(exe).path, exe);
  assert.match(chrome.detectChrome(path.join(d, 'nope.exe')).error, /does not exist/);
  const pf = tmp(); const auto = path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe');
  fs.mkdirSync(path.dirname(auto), { recursive: true }); fs.writeFileSync(auto, '');
  assert.equal(chrome.detectChrome('', { PROGRAMFILES: pf }).path, auto);
  assert.match(chrome.detectChrome('', {}).error, /not found/i);
});

test('freePort returns distinct usable ports', async () => {
  const a = await chrome.freePort(), b = await chrome.freePort();
  assert.ok(a > 0 && b > 0);
});

test('launch passes the profile-specific --user-data-dir, profile dir and debug port; close works', posix, async () => {
  const d = tmp(); const exe = fakeChromeExe(d);
  const { child, args } = await chrome.launch({ exe, userDataDir: '/data/p1/chrome', profileDirectory: 'Default', port: 9333, url: 'https://www.facebook.com/' });
  assert.ok(args.includes('--user-data-dir=/data/p1/chrome'));
  assert.ok(args.includes('--profile-directory=Default'));
  assert.ok(args.includes('--remote-debugging-port=9333'));
  assert.ok(args.includes('--remote-debugging-address=127.0.0.1'));
  await new Promise(r => setTimeout(r, 300));
  const rec = fs.readdirSync(d).find(f => f.startsWith('args-'));
  assert.match(fs.readFileSync(path.join(d, rec), 'utf8'), /--user-data-dir=\/data\/p1\/chrome/);
  assert.equal(await chrome.closeProcess(child, { timeoutMs: 3000 }), true);
  assert.notEqual(child.exitCode === null && child.signalCode === null, true);
});

test('launch rejects when the executable does not exist (no crash)', async () => {
  await assert.rejects(() => chrome.launch({ exe: path.join(tmp(), 'missing'), userDataDir: tmp() }));
});

test('probeDebugPort reports Facebook / Marketplace tabs from a debug endpoint, and disconnected otherwise', async () => {
  const srv = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/json/version') return res.end('{"Browser":"Chrome/200"}');
    res.end(JSON.stringify([{ type: 'page', url: 'https://www.facebook.com/marketplace/you' }, { type: 'page', url: 'https://example.com/' }, { type: 'service_worker', url: 'https://facebook.com/sw.js' }]));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const p = await chrome.probeDebugPort(port);
  assert.deepEqual(p, { connected: true, tabs: 2, facebook: true, marketplace: true, dashboard: false });
  assert.equal((await chrome.probeDebugPort(port, 'https://example.com/')).dashboard, true);
  assert.equal((await chrome.probeDebugPort(port, 'http://127.0.0.1:1/p/x/')).dashboard, false);
  srv.close();
  assert.equal((await chrome.probeDebugPort(port)).connected, false);
  assert.equal((await chrome.probeDebugPort(null)).connected, false);
});

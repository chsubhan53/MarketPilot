'use strict';
/**
 * Real Google Chrome integration (Windows first; Linux/macOS paths work for development only).
 * - detects Chrome, launches it with a profile-specific --user-data-dir
 * - reads only the local debug endpoint's tab URLs to show Facebook connection status
 * - never reads cookies, passwords or any browser database
 */
const fs = require('fs');
const path = require('path');
const net = require('net');
const http = require('http');
const { spawn, execFile } = require('child_process');

function candidatePaths(env = process.env) {
  const bases = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean);
  return bases.map(b => path.join(b, 'Google', 'Chrome', 'Application', 'chrome.exe'));
}

/** configured path wins; otherwise search standard Windows install locations. */
function detectChrome(configured, env = process.env) {
  if (configured) {
    return fs.existsSync(configured)
      ? { path: configured, source: 'configured' }
      : { path: null, error: `The configured Chrome path does not exist: ${configured}` };
  }
  for (const c of candidatePaths(env)) if (fs.existsSync(c)) return { path: c, source: 'auto' };
  return { path: null, error: 'Google Chrome was not found. Install Chrome or set its path in Settings.' };
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

/** Spawns Chrome. Resolves with the child once the OS reports it started; rejects if it cannot start. */
function launch({ exe, userDataDir, profileDirectory, port, url, urls }) {
  const args = [`--user-data-dir=${userDataDir}`];
  if (profileDirectory) args.push(`--profile-directory=${profileDirectory}`);
  if (port) args.push(`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1');
  args.push('--no-first-run', '--no-default-browser-check');
  for (const u of (urls || (url ? [url] : []))) args.push(u);   // each URL becomes a tab, in order
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { stdio: 'ignore', windowsHide: false });
    child.once('error', reject);
    child.once('spawn', () => { child.removeListener('error', reject); child.on('error', () => {}); resolve({ child, args }); });
  });
}

/** Opens a URL in the Chrome instance that already owns this user-data dir (Chrome forwards it as a new tab). */
function openUrlInProfile({ exe, userDataDir, profileDirectory, url }) {
  const args = [`--user-data-dir=${userDataDir}`];
  if (profileDirectory) args.push(`--profile-directory=${profileDirectory}`);
  args.push(url);
  return new Promise((resolve, reject) => {
    const c = spawn(exe, args, { stdio: 'ignore', detached: true });
    c.once('error', reject);
    c.once('spawn', () => { c.unref(); resolve(); });
  });
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Graceful close first, force after the timeout. Resolves true when the process is gone. */
function closeProcess(child, { timeoutMs = 8000 } = {}) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null || child.signalCode) return resolve(true);
    let done = false;
    const finish = (v) => { if (!done) { done = true; clearTimeout(timer); resolve(v); } };
    child.once('exit', () => finish(true));
    const timer = setTimeout(() => {
      if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], () => {});
      else { try { child.kill('SIGKILL'); } catch { /* gone */ } }
      setTimeout(() => finish(!alive(child.pid)), 1500);
    }, timeoutMs);
    if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T'], () => {});
    else { try { child.kill('SIGTERM'); } catch { finish(true); } }
  });
}

function getJSON(port, p, timeout = 1500) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: p, timeout }, res => {
      let body = '';
      res.on('data', d => { body += d; if (body.length > 1e6) req.destroy(); });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

/** Local debug endpoint probe: is Chrome reachable, is a Facebook / Marketplace tab open, is the dashboard tab open? */
async function probeDebugPort(port, dashboardPrefix) {
  const none = { connected: false, tabs: 0, facebook: false, marketplace: false, dashboard: false };
  if (!port) return none;
  try {
    await getJSON(port, '/json/version');
    const list = await getJSON(port, '/json/list');
    const urls = (Array.isArray(list) ? list : []).filter(t => t.type === 'page').map(t => String(t.url || ''));
    return {
      connected: true, tabs: urls.length,
      facebook: urls.some(u => /^https:\/\/([a-z0-9-]+\.)*facebook\.com\//i.test(u)),
      marketplace: urls.some(u => /^https:\/\/([a-z0-9-]+\.)*facebook\.com\/marketplace/i.test(u)),
      dashboard: !!dashboardPrefix && urls.some(u => u.startsWith(dashboardPrefix))
    };
  } catch { return none; }
}

async function tabsWithPrefix(port, prefix) {
  const list = await getJSON(port, '/json/list');
  return (Array.isArray(list) ? list : []).filter(t => t.type === 'page' && String(t.url || '').startsWith(prefix));
}
/** Bring an already-open tab whose URL starts with prefix to the front. Returns true if one was found. */
async function activateTab(port, prefix) {
  if (!port) return false;
  try {
    const tabs = await tabsWithPrefix(port, prefix);
    if (!tabs.length) return false;
    await getText(port, `/json/activate/${encodeURIComponent(tabs[0].id)}`);
    return true;
  } catch { return false; }
}
/** Close tabs (only ones whose URL starts with prefix, i.e. MarketPilot's own dashboard tabs). Never closes Chrome itself. */
async function closeTabs(port, prefix) {
  if (!port || !prefix) return 0;
  let n = 0;
  try { for (const t of await tabsWithPrefix(port, prefix)) { await getText(port, `/json/close/${encodeURIComponent(t.id)}`); n++; } } catch { /* chrome gone */ }
  return n;
}
function getText(port, p, timeout = 1500) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: p, timeout }, res => { let b = ''; res.on('data', d => { b += d; }); res.on('end', () => resolve(b)); });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

module.exports = { detectChrome, candidatePaths, freePort, launch, openUrlInProfile, closeProcess, probeDebugPort, activateTab, closeTabs };

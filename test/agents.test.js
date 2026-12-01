'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { Store } = require('../src/main/store');
const { AgentManager } = require('../src/main/agents');
const { AgentServer } = require('../src/server/server');
const realChrome = require('../src/main/chrome');
const { tmp, fakeChrome, fakeChromeExe, recordedArgs } = require('./helpers');
const posix = { skip: process.platform === 'win32' };
const wait = (ms) => new Promise(r => setTimeout(r, ms));

async function setup({ exe = true } = {}) {
  const store = new Store(tmp());
  const server = new AgentServer({ store });
  await server.start(0);
  const mgr = new AgentManager({ store, chrome: realChrome, server });
  mgr.defaultDir = null;
  const chromeDir = tmp('fakechrome-');
  if (exe) store.saveConfig({ chromePath: fakeChromeExe(chromeDir), startUrl: 'https://www.facebook.com/marketplace/' });
  return { store, server, mgr, chromeDir };
}
const launchUrls = (lines) => lines.flatMap(l => l.match(/http:\/\/127\.0\.0\.1:\d+\/p\/p_[a-f0-9]{12}\/launch\?code=[\w-]+/g) || []);

test('Launch Agent opens the profile Chrome with --user-data-dir, a Facebook tab and its dashboard tab (no Electron window involved)', posix, async () => {
  const { store, server, mgr, chromeDir } = await setup();
  const a = store.createNewProfile('A');
  await mgr.launchAgent(a.id); await wait(400);
  const line = recordedArgs(chromeDir).at(-1);
  assert.ok(line.includes(`--user-data-dir=${a.userDataDir}`));
  assert.ok(line.includes('--profile-directory=Default'));
  assert.ok(/--remote-debugging-port=\d+/.test(line) && line.includes('--remote-debugging-address=127.0.0.1'));
  const fbAt = line.indexOf('https://www.facebook.com/marketplace/'), dashAt = line.indexOf(`http://127.0.0.1:${server.port}/p/${a.id}/launch?code=`);
  assert.ok(fbAt > 0 && dashAt > fbAt, 'Facebook tab first, dashboard tab second, both in one Chrome');
  assert.ok(mgr.isAgentRunning(a.id) && mgr.isChromeOwned(a.id));
  await mgr.stopAgent(a.id); await mgr.closeChrome(a.id); await server.stop();
});

test('two profiles get independent Chrome sessions, ports and dashboard URLs', posix, async () => {
  const { store, server, mgr, chromeDir } = await setup();
  const a = store.createNewProfile('A'), b = store.createNewProfile('B');
  await mgr.launchAgent(a.id); await mgr.launchAgent(b.id); await wait(400);
  const lines = recordedArgs(chromeDir);
  const la = lines.find(l => l.includes(a.userDataDir)), lb = lines.find(l => l.includes(b.userDataDir));
  assert.ok(la && lb && la !== lb);
  assert.ok(!la.includes(b.userDataDir) && !lb.includes(a.userDataDir));
  assert.ok(la.includes(`/p/${a.id}/launch`) && !la.includes(`/p/${b.id}/`));
  assert.ok(lb.includes(`/p/${b.id}/launch`) && !lb.includes(`/p/${a.id}/`));
  assert.notEqual(mgr._rt(a.id).chrome.port, mgr._rt(b.id).chrome.port);
  await mgr.closeChrome(a.id);
  assert.ok(mgr.isChromeOwned(b.id) && mgr.isAgentRunning(b.id), 'closing A must not touch B');
  assert.equal(mgr.isAgentRunning(a.id), false, 'agent ends when its Chrome session ends');
  await mgr.closeChrome(b.id); await server.stop();
});

test('Chrome not installed: clear error and agent is not left enabled', async () => {
  const { store, server, mgr } = await setup({ exe: false });
  const a = store.createNewProfile('A');
  store.saveConfig({ chromePath: '/no/such/chrome', startUrl: 'https://www.facebook.com/' });
  await assert.rejects(() => mgr.launchAgent(a.id), (e) => e.code === 'CHROME_NOT_FOUND');
  assert.equal(mgr.isAgentRunning(a.id), false);
  await server.stop();
});

test('Stop Agent revokes dashboard sessions but leaves Chrome running; Open Dashboard needs a running agent', posix, async () => {
  const { store, server, mgr } = await setup();
  const a = store.createNewProfile('A');
  await assert.rejects(() => mgr.openDashboard(a.id), (e) => e.code === 'AGENT_STOPPED');
  await mgr.launchAgent(a.id);
  server.sessions.set('x', { profileId: a.id, csrf: 'c', last: Date.now() });
  await mgr.stopAgent(a.id);
  assert.equal(mgr.isAgentRunning(a.id), false); assert.equal(server.sessionCount(a.id), 0);
  assert.equal(mgr.isChromeOwned(a.id), true, 'Chrome and its data are not touched');
  assert.throws(() => server.issueLaunchUrl(a.id), /not running/);
  await mgr.closeChrome(a.id); await server.stop();
});

test('re-launching while Chrome is MarketPilot-owned adds a dashboard tab via the same user-data-dir (no second Chrome)', posix, async () => {
  const { store, server, mgr, chromeDir } = await setup();
  const a = store.createNewProfile('A');
  await mgr.launchAgent(a.id); await mgr.stopAgent(a.id);
  const pid = mgr._rt(a.id).chrome.pid;
  await mgr.launchAgent(a.id); await wait(300);
  assert.equal(mgr._rt(a.id).chrome.pid, pid, 'same Chrome process');
  const forwarded = recordedArgs(chromeDir).filter(l => !l.includes('--remote-debugging-port'));
  assert.equal(forwarded.length, 1);
  assert.ok(forwarded[0].includes(`--user-data-dir=${a.userDataDir}`) && forwarded[0].includes(`/p/${a.id}/launch?code=`));
  await mgr.closeChrome(a.id); await server.stop();
});

test('Chrome already running on the folder (not ours): dashboard opens as a tab, Chrome is never closed', posix, async () => {
  const { store, server, mgr, chromeDir } = await setup();
  const ud = fakeChrome(path.join(tmp(), 'ud'));
  const p = store.registerExistingProfile({ userDataDir: ud, profileDirectory: 'Default', name: 'Ext' }, { defaultUserDataDir: null });
  fs.symlinkSync('otherhost-99', path.join(ud, 'SingletonLock'));
  await assert.rejects(() => mgr.launchChrome(p.id), (e) => e.code === 'PROFILE_IN_USE');
  await mgr.launchAgent(p.id); await wait(300);
  assert.equal(mgr.isChromeOwned(p.id), false, 'we did not start a second Chrome on that folder');
  const line = recordedArgs(chromeDir).at(-1);
  assert.ok(line.includes(`--user-data-dir=${ud}`) && line.includes('--profile-directory=Default') && launchUrls([line]).length === 1);
  assert.ok(!line.includes('--remote-debugging-port'));
  assert.equal((await mgr.status(p.id)).chrome.state, 'external');
  await assert.rejects(() => mgr.closeChrome(p.id), (e) => e.code === 'NOT_OWNED');
  await mgr.stopAgent(p.id);
  assert.ok(fs.lstatSync(path.join(ud, 'SingletonLock')), 'external Chrome untouched');
  await server.stop();
});

test('two profiles on the same Chrome folder cannot both be active', posix, async () => {
  const { store, server, mgr } = await setup();
  const ud = fakeChrome(path.join(tmp(), 'User Data'), { Default: 'Main', 'Profile 1': 'FB' });
  const p1 = store.registerExistingProfile({ userDataDir: ud, profileDirectory: 'Default', name: 'One' }, { defaultUserDataDir: null });
  const p2 = store.registerExistingProfile({ userDataDir: ud, profileDirectory: 'Profile 1', name: 'Two' }, { defaultUserDataDir: null });
  await mgr.launchAgent(p1.id);
  await assert.rejects(() => mgr.launchAgent(p2.id), (e) => e.code === 'FOLDER_SHARED');
  await assert.rejects(() => mgr.launchChrome(p2.id), (e) => e.code === 'FOLDER_SHARED');
  assert.equal(mgr.isAgentRunning(p2.id), false);
  await mgr.closeChrome(p1.id); await server.stop();
});

test('Restart Agent: restarts the Chrome MarketPilot owns and reconnects the dashboard', posix, async () => {
  const { store, server, mgr, chromeDir } = await setup();
  const a = store.createNewProfile('A');
  await mgr.launchAgent(a.id);
  const pid1 = mgr._rt(a.id).chrome.pid;
  await mgr.restartAgent(a.id); await wait(400);
  assert.ok(mgr.isAgentRunning(a.id) && mgr.isChromeOwned(a.id));
  assert.notEqual(mgr._rt(a.id).chrome.pid, pid1);
  assert.equal(launchUrls(recordedArgs(chromeDir)).length, 2, 'a fresh one-time launch URL was issued');
  await mgr.closeChrome(a.id); await server.stop();
});

test('plain Launch Chrome opens Facebook only; Close Chrome stops it; status shows state', posix, async () => {
  const { store, server, mgr, chromeDir } = await setup();
  const a = store.createNewProfile('A');
  await mgr.launchChrome(a.id); await wait(400);
  assert.equal(launchUrls(recordedArgs(chromeDir)).length, 0);
  const s = await mgr.status(a.id);
  assert.equal(s.chrome.state, 'running'); assert.equal(s.agent.running, false);
  await mgr.closeChrome(a.id);
  assert.equal((await mgr.status(a.id)).chrome.state, 'stopped');
  await server.stop();
});

test('status: missing folder is unhealthy; openUrl only allows facebook.com', async () => {
  const { store, server, mgr } = await setup();
  const a = store.createNewProfile('A');
  fs.rmSync(a.userDataDir, { recursive: true });
  assert.equal((await mgr.status(a.id)).health.level, 'bad');
  await assert.rejects(() => mgr.openUrl(a.id, 'https://evil.com/'), /facebook\.com/);
  await assert.rejects(() => mgr.openUrl(a.id, 'https://facebook.com.evil.com/'), /facebook\.com/);
  await server.stop();
});

'use strict';
/**
 * MarketPilot Command Center - Electron main process.
 * Only ONE BrowserWindow exists (the Command Center). Profile Agent Dashboards are NOT Electron windows:
 * they are web pages served by the local AgentServer and opened as tabs in each profile's own Chrome.
 */
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, Menu, session } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

const { Store } = require('./src/main/store');
const chrome = require('./src/main/chrome');
const { analyzeChromeFolder } = require('./src/main/analyzer');
const { AgentManager } = require('./src/main/agents');
const { AgentServer } = require('./src/server/server');

const OWNER = { name: 'Hafiz Subhan Ali', instagram: 'https://www.instagram.com/ch_subhan53/', github: 'https://github.com/chsubhan53' };

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

let mainWindow = null;
let store = null;
let manager = null;
let server = null;

// ---------------------------------------------------------------- helpers
function hardenSession(ses) {
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
}

/** Wrap a handler: validates the sender, returns { ok, data } | { ok:false, error } so errors reach the UI cleanly. */
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) throw new Error('Unauthorized.');
      return { ok: true, data: await fn(event, ...args) };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });
}

async function confirmBox({ message, detail, confirmLabel }) {
  const opts = { type: 'question', buttons: [confirmLabel, 'Cancel'], defaultId: 1, cancelId: 1, noLink: true, message, detail };
  const r = mainWindow && !mainWindow.isDestroyed() ? await dialog.showMessageBox(mainWindow, opts) : await dialog.showMessageBox(opts);
  return r.response === 0;
}

let lastCpu = os.cpus();
function systemUsage() {
  const cur = os.cpus();
  let idle = 0, total = 0;
  cur.forEach((c, i) => {
    const p = lastCpu[i] || c;
    for (const k of Object.keys(c.times)) { const d = c.times[k] - (p.times[k] || 0); total += d; if (k === 'idle') idle += d; }
  });
  lastCpu = cur;
  const totalMem = os.totalmem(), freeMem = os.freemem();
  let appKB = 0;
  try { appKB = app.getAppMetrics().reduce((s, m) => s + (m.memory?.workingSetSize || 0), 0); } catch { /* ignore */ }
  return {
    cpuPercent: total ? Math.round(100 * (1 - idle / total)) : 0,
    memUsedPercent: Math.round(100 * (1 - freeMem / totalMem)),
    memTotalMB: Math.round(totalMem / 1048576),
    memFreeMB: Math.round(freeMem / 1048576),
    appMemoryMB: Math.round(appKB / 1024)
  };
}

// ---------------------------------------------------------------- the only window
function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1380, height: 880, minWidth: 1050, minHeight: 700, backgroundColor: '#0a0f1f',
    title: 'MarketPilot Command Center', show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true }
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (e) => e.preventDefault());
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.loadFile(path.join(__dirname, 'src', 'renderer', 'index.html'));
  mainWindow.on('closed', () => { mainWindow = null; app.quit(); });
}

function broadcast() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('state:changed');
}

// ---------------------------------------------------------------- IPC (Command Center only)
function registerIpc() {
  handle('app:info', () => ({
    version: app.getVersion(), dataDir: store.base, owner: OWNER, platform: process.platform, serverOrigin: server.origin,
    chrome: chrome.detectChrome(store.getConfig().chromePath)
  }));

  handle('state:get', async () => ({ profiles: await manager.statusAll(), system: systemUsage() }));

  // --- Add profile, option A (existing). Step 1 = pick + analyse, step 2 = register.
  handle('profiles:pick-existing', async () => {
    const r = await dialog.showOpenDialog(mainWindow, {
      title: 'Select an existing Chrome user-data folder or profile folder',
      properties: ['openDirectory']
    });
    if (r.canceled || !r.filePaths.length) return { canceled: true };
    return { canceled: false, analysis: analyzeChromeFolder(r.filePaths[0]) };
  });

  handle('profiles:register-existing', async (_e, payload) => {
    const p = store.registerExistingProfile({
      userDataDir: String(payload?.userDataDir || ''), profileDirectory: String(payload?.profileDirectory || ''), name: payload?.name
    });
    let agentError = null;
    try { await manager.launchAgent(p.id); } catch (err) { agentError = err.message; store.appendLog(p.id, 'error', `Agent launch failed: ${err.message}`); }
    return { profile: p, agentError };
  });

  // --- Add profile, option B (new isolated profile: own Chrome folder, Chrome opens, you sign in yourself)
  handle('profiles:create-new', async (_e, name) => {
    const p = store.createNewProfile(name);
    let agentError = null;
    try { await manager.launchAgent(p.id); } catch (err) { agentError = err.message; store.appendLog(p.id, 'error', `Agent launch failed: ${err.message}`); }
    return { profile: p, agentError };
  });

  handle('profiles:remove', async (_e, id) => {
    const p = store.getProfile(id);
    if (manager.isChromeOwned(id)) throw new Error('Close Chrome for this profile before removing it.');
    const ok = await confirmBox({
      message: `Remove "${p.name}" from MarketPilot?`,
      detail: `Only the MarketPilot entry is removed. The Chrome folder is NOT deleted:\n${p.userDataDir}\n\nYour Facebook login and browser data stay exactly where they are.`,
      confirmLabel: 'Remove from MarketPilot'
    });
    if (!ok) return { removed: false };
    await manager.stopAgent(id);
    store.removeProfile(id);
    manager.runtime.delete(id);
    return { removed: true };
  });

  handle('profiles:reveal', async (_e, id) => {
    const err = await shell.openPath(store.getProfile(id).userDataDir);
    if (err) throw new Error(err);
  });

  handle('agents:launch', (_e, id) => manager.launchAgent(id));
  handle('agents:open-dashboard', (_e, id) => manager.openDashboard(id));
  handle('agents:stop', (_e, id) => manager.stopAgent(id));
  handle('agents:restart', (_e, id) => manager.restartAgent(id));
  handle('agents:launch-chrome', (_e, id) => manager.launchChrome(id));
  handle('agents:close-chrome', (_e, id) => manager.closeChrome(id));

  // Aggregated read-only views (the hub may see all profiles; a dashboard session may only see its own)
  handle('data:products', () => store.listProfiles().flatMap(p => store.listProducts(p.id).map(x => ({ ...x, profileId: p.id, profileName: p.name }))));
  handle('data:listings', () => store.listProfiles().flatMap(p => store.listListings(p.id).map(x => ({ ...x, profileId: p.id, profileName: p.name }))));
  handle('data:logs', () => store.allLogs(300));

  handle('reports:export', async () => {
    const profiles = await manager.statusAll();
    const rows = [['Profile', 'Type', 'Products', 'Listings', 'Needs Review', 'Draft Ready', 'Approved', 'Chrome', 'Health']];
    for (const p of profiles) rows.push([p.name, p.type, p.counts.products, p.counts.listings, p.counts.needsReview, p.counts.draftReady, p.counts.approved, p.chrome.state, p.health.label]);
    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const r = await dialog.showSaveDialog(mainWindow, { title: 'Export report', defaultPath: 'marketpilot-report.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] });
    if (r.canceled || !r.filePath) return { saved: false };
    fs.writeFileSync(r.filePath, '\ufeff' + csv, 'utf8');
    return { saved: true, path: r.filePath };
  });

  handle('settings:get', () => ({ config: store.getConfig(), chrome: chrome.detectChrome(store.getConfig().chromePath), dataDir: store.base, serverOrigin: server.origin }));
  handle('settings:save', (_e, cfg) => {
    const saved = store.saveConfig(cfg);
    store.appendLog(null, 'info', 'Global settings saved.');
    return { config: saved, chrome: chrome.detectChrome(saved.chromePath) };
  });
  handle('settings:browse-chrome', async () => {
    const r = await dialog.showOpenDialog(mainWindow, { title: 'Select chrome.exe', properties: ['openFile'], filters: [{ name: 'Chrome', extensions: ['exe'] }] });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('shell:open-external', (_e, which) => {
    const url = which === 'github' ? OWNER.github : which === 'instagram' ? OWNER.instagram : null;
    if (!url) throw new Error('Unknown link.');
    return shell.openExternal(url);
  });
}

// ---------------------------------------------------------------- lifecycle
app.on('second-instance', () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); } });

app.whenReady().then(async () => {
  if (!gotLock) return;
  Menu.setApplicationMenu(null);
  hardenSession(session.defaultSession);
  store = new Store(app.getPath('userData'));
  const backup = store.migrateIfNeeded();          // backs up existing data before first v3 start
  server = new AgentServer({ store, copyText: (t) => clipboard.writeText(t), confirm: confirmBox });
  manager = new AgentManager({ store, chrome, server });
  manager.on('changed', broadcast);
  try {
    const port = await server.start(store.getConfig().serverPort);
    store.appendLog(null, 'info', `Dashboard server listening on 127.0.0.1:${port}${backup ? ` (data backed up to ${backup})` : ''}.`);
  } catch (err) {
    dialog.showErrorBox('MarketPilot', `The local dashboard server could not start: ${err.message}`);
    return app.quit();
  }
  registerIpc();
  store.appendLog(null, 'info', 'Command Center started.');
  createMainWindow();
});

app.on('before-quit', () => { if (server) server.stop(); });
app.on('window-all-closed', () => { app.quit(); });

'use strict';
/**
 * Runtime state of every profile.
 *   agent  = the profile's dashboard, served by the local AgentServer and opened as a TAB in that profile's Chrome
 *   chrome = the Chrome process this app started for the profile (own --user-data-dir, own debug port)
 *
 * No Electron windows are created for agents. Rules enforced here:
 *   - one Chrome user-data folder is never used by two active profiles
 *   - Chrome that MarketPilot did not start is never closed; at most a tab is opened in it
 *   - Stop Agent revokes dashboard sessions and closes only MarketPilot's own dashboard tab
 */
const EventEmitter = require('events');
const fs = require('fs');
const { isChromeInUse, normDir, defaultUserDataDir } = require('./analyzer');

class AgentManager extends EventEmitter {
  /** @param {{store:Store, chrome:object, server:AgentServer}} deps */
  constructor({ store, chrome, server }) {
    super();
    this.store = store; this.chrome = chrome; this.server = server;
    this.runtime = new Map();
    server.setManager(this);
  }

  _rt(id) { if (!this.runtime.has(id)) this.runtime.set(id, { chrome: null }); return this.runtime.get(id); }
  _fail(code, message) { const e = new Error(message); e.code = code; return e; }
  isAgentRunning(id) { return this.server.isEnabled(id); }
  isChromeOwned(id) { const c = this._rt(id).chrome; return !!(c && c.child.exitCode === null && !c.child.signalCode); }
  _port(id) { return this.isChromeOwned(id) ? this._rt(id).chrome.port : null; }
  getDebugPort(id) { return this._port(id); }

  _chromeExe() {
    const found = this.chrome.detectChrome(this.store.getConfig().chromePath);
    if (!found.path) throw this._fail('CHROME_NOT_FOUND', found.error);
    return found.path;
  }
  _assertFolderFree(profile) {
    const key = normDir(profile.userDataDir);
    for (const other of this.store.listProfiles()) {
      if (other.id === profile.id || normDir(other.userDataDir) !== key) continue;
      if (this.isChromeOwned(other.id) || this.isAgentRunning(other.id)) {
        throw this._fail('FOLDER_SHARED', `Profile "${other.name}" is already active on the same Chrome folder. Stop it first - one Chrome folder can only serve one active profile.`);
      }
    }
  }

  // ---------- Chrome (owned) ----------
  async _spawnChrome(profile, urls) {
    const id = profile.id, rt = this._rt(id);
    const exe = this._chromeExe();
    if (!fs.existsSync(profile.userDataDir)) throw this._fail('FOLDER_MISSING', `The Chrome folder no longer exists: ${profile.userDataDir}`);
    const def = this.defaultDir !== undefined ? this.defaultDir : defaultUserDataDir();
    const isDefaultDir = !!def && normDir(def) === normDir(profile.userDataDir);
    // Chrome 136+ ignores remote debugging on its default data dir, so no port there.
    const port = isDefaultDir ? null : await this.chrome.freePort();
    const { child } = await this.chrome.launch({ exe, userDataDir: profile.userDataDir, profileDirectory: profile.profileDirectory, port, urls });
    rt.chrome = { child, port, pid: child.pid, startedAt: new Date().toISOString() };
    child.once('exit', (code) => {
      if (rt.chrome && rt.chrome.child === child) rt.chrome = null;
      this.store.appendLog(id, 'info', `Chrome closed (exit code ${code ?? 'n/a'}).`);
      if (this.server.isEnabled(id)) { this.server.disable(id); this.store.appendLog(id, 'info', 'Agent stopped (its Chrome session ended).'); }
      this.emit('changed', id);
    });
    this.store.appendLog(id, 'info', `Chrome launched (pid ${child.pid}${port ? `, debug port ${port}` : ', no debug port'}).`);
    return { port };
  }

  /** Chrome only (Facebook tab, no dashboard). Refuses when Chrome from outside MarketPilot already uses the folder. */
  async launchChrome(id) {
    const profile = this.store.getProfile(id);
    if (this.isChromeOwned(id)) return { alreadyRunning: true };
    this._assertFolderFree(profile);
    if (fs.existsSync(profile.userDataDir) && isChromeInUse(profile.userDataDir)) {
      throw this._fail('PROFILE_IN_USE', 'Chrome is already running with this profile folder (started outside MarketPilot). Close all of its Chrome windows - also check the system tray - and try again. MarketPilot never forces it closed. (Launch Agent can still open the dashboard as a tab in that Chrome.)');
    }
    const r = await this._spawnChrome(profile, [this.store.getConfig().startUrl]);
    this.emit('changed', id);
    return { launched: true, port: r.port };
  }

  async closeChrome(id) {
    const profile = this.store.getProfile(id);
    if (!this.isChromeOwned(id)) {
      if (fs.existsSync(profile.userDataDir) && isChromeInUse(profile.userDataDir)) throw this._fail('NOT_OWNED', 'This Chrome was not started by MarketPilot, so MarketPilot will not close it. Close it yourself.');
      return { closed: false };
    }
    const ok = await this.chrome.closeProcess(this._rt(id).chrome.child);
    if (!ok) throw this._fail('CLOSE_FAILED', 'Chrome did not close. Close its windows manually.');
    return { closed: true };
  }

  async openUrl(id, url) {
    const profile = this.store.getProfile(id);
    if (!/^https:\/\/([a-z0-9-]+\.)*facebook\.com(\/|$)/i.test(url)) throw new Error('Only facebook.com addresses can be opened.');
    if (this.isChromeOwned(id) || (fs.existsSync(profile.userDataDir) && isChromeInUse(profile.userDataDir))) {
      await this._openIn(profile, url);       // adds a tab to the running Chrome of this profile
      return { opened: true };
    }
    this._assertFolderFree(profile);
    await this._spawnChrome(profile, [url]);
    this.emit('changed', id);
    return { launched: true };
  }
  _openIn(profile, url) {
    return this.chrome.openUrlInProfile({ exe: this._chromeExe(), userDataDir: profile.userDataDir, profileDirectory: profile.profileDirectory, url });
  }

  // ---------- agent (= dashboard tab in the profile's own Chrome) ----------
  /** Launch Agent: enable the dashboard, open the profile's Chrome with a Facebook tab and the dashboard tab. */
  async launchAgent(id) {
    const profile = this.store.getProfile(id);
    this._assertFolderFree(profile);
    this._chromeExe();   // fail early with a clear message when Chrome is missing
    const wasEnabled = this.server.isEnabled(id);
    this.server.enable(id);
    try {
      if (this.isChromeOwned(id)) {
        await this._openDashboardTab(profile);
      } else if (fs.existsSync(profile.userDataDir) && isChromeInUse(profile.userDataDir)) {
        // Chrome is running on this folder but not started by us: do not close or restart it, just add a tab.
        await this._openIn(profile, this.server.issueLaunchUrl(id));
        this.store.appendLog(id, 'info', 'Chrome was already running for this profile (not started by MarketPilot). Dashboard opened as a new tab; MarketPilot will not close that Chrome.');
      } else {
        await this._spawnChrome(profile, [this.store.getConfig().startUrl, this.server.issueLaunchUrl(id)]);
      }
    } catch (err) {
      if (!wasEnabled) this.server.disable(id);
      throw err;
    }
    this.store.appendLog(id, 'info', 'Agent launched (Facebook tab + dashboard tab).');
    this.emit('changed', id);
  }

  async _openDashboardTab(profile) {
    const id = profile.id, port = this._port(id);
    await this.chrome.closeTabs(port, this.server.dashboardPrefix(id));      // replace stale dashboard tabs
    await this._openIn(profile, this.server.issueLaunchUrl(id));
  }

  /** Open Dashboard: focus the dashboard tab if it is open with a live session, otherwise open it. */
  async openDashboard(id) {
    const profile = this.store.getProfile(id);
    if (!this.server.isEnabled(id)) throw this._fail('AGENT_STOPPED', 'The agent is not running. Click Launch Agent first.');
    const port = this._port(id);
    if (port && this.server.sessionCount(id) > 0 && await this.chrome.activateTab(port, this.server.dashboardPrefix(id))) return { focused: true };
    if (this.isChromeOwned(id)) await this._openDashboardTab(profile);
    else if (fs.existsSync(profile.userDataDir) && isChromeInUse(profile.userDataDir)) await this._openIn(profile, this.server.issueLaunchUrl(id));
    else return this.launchAgent(id).then(() => ({ launched: true }));
    return { opened: true };
  }

  /** Stop Agent: revoke sessions and close MarketPilot's own dashboard tab. Chrome and all Chrome data stay. */
  async stopAgent(id) {
    this.store.getProfile(id);
    const port = this._port(id);
    this.server.disable(id);
    if (port) await this.chrome.closeTabs(port, this.server.dashboardPrefix(id));
    this.store.appendLog(id, 'info', 'Agent stopped.');
    this.emit('changed', id);
  }

  /** Restart Agent: stop, restart Chrome only if MarketPilot owns it, then launch the agent again. */
  async restartAgent(id) {
    const owned = this.isChromeOwned(id);
    await this.stopAgent(id);
    if (owned) await this.closeChrome(id);
    await this.launchAgent(id);
    this.store.appendLog(id, 'info', 'Agent restarted.');
  }

  // ---------- status ----------
  async status(id) {
    const profile = this.store.getProfile(id);
    const owned = this.isChromeOwned(id);
    const folderOk = fs.existsSync(profile.userDataDir);
    let chromeState = 'stopped';
    if (owned) chromeState = 'running';
    else if (folderOk && isChromeInUse(profile.userDataDir)) chromeState = 'external';
    const probe = owned ? await this.chrome.probeDebugPort(this._port(id), this.server.dashboardPrefix(id)) : { connected: false, tabs: 0, facebook: false, marketplace: false, dashboard: false };
    const rt = this._rt(id);
    const running = this.isAgentRunning(id);

    let health;
    if (!folderOk) health = { level: 'bad', label: 'Chrome folder missing' };
    else if (owned && probe.connected && probe.facebook) health = { level: 'ok', label: 'Healthy' };
    else if (owned && probe.connected) health = { level: 'warn', label: 'Sign in to Facebook' };
    else if (owned) health = { level: 'warn', label: 'Chrome running, no link' };
    else if (chromeState === 'external') health = { level: 'warn', label: 'Chrome used elsewhere' };
    else health = { level: 'idle', label: 'Idle' };

    return {
      ...profile, folderOk,
      agent: { running, sessions: this.server.sessionCount(id), dashboardOpen: probe.dashboard },
      chrome: { state: chromeState, pid: owned ? rt.chrome.pid : null, port: owned ? rt.chrome.port : null, startedAt: owned ? rt.chrome.startedAt : null, ...probe },
      counts: this.store.counts(id), health
    };
  }

  async statusAll() { return Promise.all(this.store.listProfiles().map(p => this.status(p.id))); }
}

module.exports = { AgentManager };


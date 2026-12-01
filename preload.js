'use strict';
// Main Command Center bridge. The renderer gets ONLY these named functions - no Node, no ipcRenderer.
const { contextBridge, ipcRenderer } = require('electron');

const call = async (channel, ...args) => {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r || !r.ok) throw new Error((r && r.error) || 'Unknown error');
  return r.data;
};

contextBridge.exposeInMainWorld('mp', {
  appInfo: () => call('app:info'),
  getState: () => call('state:get'),
  pickExisting: () => call('profiles:pick-existing'),
  registerExisting: (payload) => call('profiles:register-existing', payload),
  createNew: (name) => call('profiles:create-new', name),
  removeProfile: (id) => call('profiles:remove', id),
  revealProfile: (id) => call('profiles:reveal', id),
  launchAgent: (id) => call('agents:launch', id),
  openDashboard: (id) => call('agents:open-dashboard', id),
  stopAgent: (id) => call('agents:stop', id),
  restartAgent: (id) => call('agents:restart', id),
  launchChrome: (id) => call('agents:launch-chrome', id),
  closeChrome: (id) => call('agents:close-chrome', id),
  allProducts: () => call('data:products'),
  allListings: () => call('data:listings'),
  allLogs: () => call('data:logs'),
  exportReport: () => call('reports:export'),
  getSettings: () => call('settings:get'),
  saveSettings: (cfg) => call('settings:save', cfg),
  browseChrome: () => call('settings:browse-chrome'),
  openLink: (which) => call('shell:open-external', which),
  onStateChanged: (cb) => {
    const h = () => cb();
    ipcRenderer.on('state:changed', h);
    return () => ipcRenderer.removeListener('state:changed', h);
  }
});

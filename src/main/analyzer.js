'use strict';
/**
 * Read-only inspection of Chrome user-data folders.
 * Nothing here writes, moves or deletes anything inside a Chrome folder.
 * It only reads the small "Local State" JSON (for profile display names) and
 * checks for existence of marker files.
 */
const fs = require('fs');
const path = require('path');

const PROFILE_DIR_RE = /^(Default|Profile \d+)$/;

function exists(p) { try { fs.accessSync(p); return true; } catch { return false; } }
function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }

function normDir(p) {
  let n = path.resolve(p);
  if (process.platform === 'win32') n = n.toLowerCase();
  return n.replace(/[\\/]+$/, '');
}

function defaultUserDataDir(env = process.env) {
  return env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Google', 'Chrome', 'User Data') : null;
}

function readLocalState(userDataDir) {
  try { return JSON.parse(fs.readFileSync(path.join(userDataDir, 'Local State'), 'utf8')); } catch { return null; }
}

/** Profiles inside a user-data dir: [{ dir: 'Profile 3', name: 'FB Testing' }] */
function listChromeProfiles(userDataDir) {
  const names = (readLocalState(userDataDir)?.profile?.info_cache) || {};
  const found = new Map();
  let entries = [];
  try { entries = fs.readdirSync(userDataDir, { withFileTypes: true }); } catch { /* ignore */ }
  for (const e of entries) {
    if (e.isDirectory() && PROFILE_DIR_RE.test(e.name) && exists(path.join(userDataDir, e.name, 'Preferences'))) {
      found.set(e.name, { dir: e.name, name: names[e.name]?.name || e.name });
    }
  }
  return [...found.values()].sort((a, b) => a.dir.localeCompare(b.dir, undefined, { numeric: true }));
}

/**
 * Is another Chrome process currently using this user-data dir?
 * Windows: Chrome keeps "lockfile" open exclusively, so opening it fails while Chrome runs.
 * Others: Chrome creates a SingletonLock symlink.
 */
function isChromeInUse(userDataDir) {
  if (process.platform === 'win32') {
    const lock = path.join(userDataDir, 'lockfile');
    try {
      const fd = fs.openSync(lock, 'r+');
      fs.closeSync(fd);
      return false;
    } catch (err) {
      return err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES';
    }
  }
  try { fs.lstatSync(path.join(userDataDir, 'SingletonLock')); return true; } catch { return false; }
}

/**
 * Inspect a folder the user picked.
 * Accepts either a Chrome user-data dir (contains "Local State") or a single profile
 * folder inside one (contains "Preferences", parent contains "Local State").
 */
function analyzeChromeFolder(selected, opts = {}) {
  const warnings = [];
  const fail = (error) => ({ ok: false, error, warnings });
  if (!selected || typeof selected !== 'string') return fail('No folder selected.');
  if (!isDir(selected)) return fail('The selected path is not a folder.');

  let userDataDir = path.resolve(selected);
  let preselected = null;
  const hasLocalState = exists(path.join(userDataDir, 'Local State'));
  const hasPrefs = exists(path.join(userDataDir, 'Preferences'));

  if (!hasLocalState) {
    if (hasPrefs) {
      const parent = path.dirname(userDataDir);
      if (!exists(path.join(parent, 'Local State'))) {
        return fail('This looks like a Chrome profile folder, but its parent is not a valid Chrome user-data folder ("Local State" is missing).');
      }
      preselected = path.basename(userDataDir);
      userDataDir = parent;
    } else {
      return fail('This folder does not look like a Chrome profile. Expected a Chrome user-data folder (contains "Local State") or a profile folder such as "Default" or "Profile 1" (contains "Preferences").');
    }
  }

  const profiles = listChromeProfiles(userDataDir);
  if (!profiles.length) return fail('No Chrome profiles were found in this user-data folder.');
  if (!preselected) preselected = profiles.find(p => p.dir === 'Default')?.dir || profiles[0].dir;
  if (!profiles.some(p => p.dir === preselected)) return fail(`Profile folder "${preselected}" is not a valid Chrome profile.`);

  const def = opts.defaultUserDataDir !== undefined ? opts.defaultUserDataDir : defaultUserDataDir();
  const isDefaultUserData = !!def && normDir(def) === normDir(userDataDir);
  const inUse = isChromeInUse(userDataDir);

  if (isDefaultUserData) {
    warnings.push('This is the main Chrome data folder. Chrome 136+ disables remote debugging for it, so MarketPilot cannot show the Facebook tab connection here. You must close every Chrome window before launching it from MarketPilot.');
  }
  if (inUse) {
    warnings.push('Chrome is running with this folder right now. You can register it, but close all Chrome windows (also check the system tray) before launching it from MarketPilot.');
  }
  return { ok: true, userDataDir, profiles, selectedProfile: preselected, isDefaultUserData, inUse, warnings };
}

module.exports = { analyzeChromeFolder, listChromeProfiles, isChromeInUse, defaultUserDataDir, normDir, exists, isDir, PROFILE_DIR_RE };

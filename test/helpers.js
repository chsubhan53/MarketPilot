'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const tmp = (p = 'mp-') => fs.mkdtempSync(path.join(os.tmpdir(), p));
/** Build a fake Chrome user-data dir: { 'Default': 'Person 1', 'Profile 3': 'FB Testing' } */
function fakeChrome(dir, profiles = { Default: 'Person 1' }) {
  fs.mkdirSync(dir, { recursive: true });
  const info = {};
  for (const [d, name] of Object.entries(profiles)) {
    fs.mkdirSync(path.join(dir, d), { recursive: true });
    fs.writeFileSync(path.join(dir, d, 'Preferences'), '{}');
    fs.writeFileSync(path.join(dir, d, 'Cookies'), 'SECRET-COOKIE-DATA-' + d);
    info[d] = { name };
  }
  fs.writeFileSync(path.join(dir, 'Local State'), JSON.stringify({ profile: { info_cache: info } }));
  return dir;
}
/** Hash of every file (path + content) under a dir - proves a folder was not touched. */
function treeHash(dir) {
  const h = crypto.createHash('sha256');
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      h.update(path.relative(dir, p));
      if (e.isDirectory()) walk(p); else h.update(fs.readFileSync(p));
    }
  })(dir);
  return h.digest('hex');
}
/** A fake "chrome" executable: records its args, then sleeps. */
function fakeChromeExe(dir) {
  const exe = path.join(dir, 'fake-chrome.sh');
  // Records its arguments. Acts like a Chrome that stays open only when launched with a debug port
  // (MarketPilot-owned launch); a launch without one (URL forwarded to a running Chrome) exits at once.
  fs.writeFileSync(exe, `#!/bin/sh\necho "$@" > "${dir}/args-$$.txt"\ncase "$*" in *--remote-debugging-port*) exec sleep 60;; esac\nexit 0\n`, { mode: 0o755 });
  return exe;
}
/** All argument lines recorded by the fake chrome, oldest first. */
function recordedArgs(dir) {
  return fs.readdirSync(dir).filter(f => f.startsWith('args-')).map(f => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs, s: fs.readFileSync(path.join(dir, f), 'utf8').trim() }))
    .sort((a, b) => a.t - b.t).map(x => x.s);
}
module.exports = { tmp, fakeChrome, treeHash, fakeChromeExe, recordedArgs };

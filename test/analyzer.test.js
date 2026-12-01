'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { analyzeChromeFolder, isChromeInUse, listChromeProfiles } = require('../src/main/analyzer');
const { tmp, fakeChrome, treeHash } = require('./helpers');

test('detects profiles and display names from a user-data dir', () => {
  const ud = fakeChrome(path.join(tmp(), 'User Data'), { Default: 'Main', 'Profile 2': 'FB Testing', 'Profile 10': 'Ten' });
  const r = analyzeChromeFolder(ud, { defaultUserDataDir: null });
  assert.ok(r.ok);
  assert.deepEqual(r.profiles.map(p => p.name), ['Main', 'FB Testing', 'Ten']);
  assert.equal(r.selectedProfile, 'Default');
});

test('picking a profile folder itself resolves to parent + profile dir', () => {
  const ud = fakeChrome(path.join(tmp(), 'User Data'), { Default: 'Main', 'Profile 2': 'FB Testing' });
  const r = analyzeChromeFolder(path.join(ud, 'Profile 2'), { defaultUserDataDir: null });
  assert.ok(r.ok); assert.equal(r.userDataDir, ud); assert.equal(r.selectedProfile, 'Profile 2');
});

test('invalid folders are rejected with a clear message', () => {
  assert.equal(analyzeChromeFolder(tmp()).ok, false);
  assert.match(analyzeChromeFolder(tmp()).error, /does not look like a Chrome profile/);
  assert.match(analyzeChromeFolder('/nonexistent/xyz').error, /not a folder/);
  assert.match(analyzeChromeFolder('').error, /No folder/);
  const lonely = tmp(); fs.writeFileSync(path.join(lonely, 'Preferences'), '{}');
  assert.match(analyzeChromeFolder(lonely).error, /parent/);
});

test('analysis is read-only', () => {
  const ud = fakeChrome(path.join(tmp(), 'ud'), { Default: 'A', 'Profile 1': 'B' }); const h = treeHash(ud);
  analyzeChromeFolder(ud); analyzeChromeFolder(path.join(ud, 'Profile 1')); listChromeProfiles(ud);
  assert.equal(treeHash(ud), h);
});

test('default Chrome dir and in-use Chrome produce warnings', { skip: process.platform === 'win32' }, () => {
  const ud = fakeChrome(path.join(tmp(), 'User Data'));
  assert.ok(analyzeChromeFolder(ud, { defaultUserDataDir: ud }).warnings.some(w => /main Chrome data folder/.test(w)));
  assert.equal(isChromeInUse(ud), false);
  fs.symlinkSync('host-1234', path.join(ud, 'SingletonLock'));
  assert.equal(isChromeInUse(ud), true);
  assert.ok(analyzeChromeFolder(ud, { defaultUserDataDir: null }).warnings.some(w => /Chrome is running/.test(w)));
});

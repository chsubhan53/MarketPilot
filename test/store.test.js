'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { Store } = require('../src/main/store');
const { tmp, fakeChrome, treeHash } = require('./helpers');

test('new profiles get unique ids and separate Chrome folders', () => {
  const s = new Store(tmp());
  const a = s.createNewProfile('Facebook Store 2'), b = s.createNewProfile('UK Marketplace');
  assert.notEqual(a.id, b.id);
  assert.notEqual(a.userDataDir, b.userDataDir);
  assert.ok(fs.existsSync(a.userDataDir) && fs.existsSync(b.userDataDir));
  assert.throws(() => s.createNewProfile('facebook store 2'), /already exists/);
  assert.throws(() => s.createNewProfile('   '), /required/);
});

test('profile data is isolated: A cannot see B products, listings, images or logs', () => {
  const s = new Store(tmp());
  const a = s.createNewProfile('A'), b = s.createNewProfile('B');
  s.saveProduct(a.id, { name: 'Bike', price: 100 });
  s.createListing(a.id, { title: 'Bike', description: 'd', price: 100 });
  assert.equal(s.listProducts(a.id).length, 1);
  assert.equal(s.listProducts(b.id).length, 0);
  assert.equal(s.listListings(b.id).length, 0);
  const src = path.join(tmp(), 'x.png'); fs.writeFileSync(src, 'png');
  const { added } = s.addImages(a.id, [src]);
  assert.equal(s.listImages(a.id).length, 1);
  assert.equal(s.listImages(b.id).length, 0);
  assert.throws(() => s.imagePath(b.id, added[0]), /not found/);
  assert.ok(s.readLogs(b.id).every(l => !/Bike/.test(l.message)));
});

test('path traversal / forged profile ids are rejected', () => {
  const s = new Store(tmp());
  for (const bad of ['../etc', '..', 'p_../../x', '', null, 'p_zzzzzzzzzzzz', '/abs']) {
    assert.throws(() => s.profileDir(bad), /Invalid profile/, String(bad));
    assert.throws(() => s.listProducts(bad));
  }
});

test('image name traversal cannot escape the profile images folder', () => {
  const s = new Store(tmp());
  const a = s.createNewProfile('A');
  assert.throws(() => s.imagePath(a.id, '../../profiles.json'), /not found/);
});

test('import existing: registers in place, original folder byte-identical, duplicates rejected', () => {
  const root = tmp(); const ud = fakeChrome(path.join(root, 'User Data'), { Default: 'Main', 'Profile 3': 'FB Testing' });
  const before = treeHash(ud);
  const s = new Store(tmp());
  const p = s.registerExistingProfile({ userDataDir: ud, profileDirectory: 'Profile 3', name: '' }, { defaultUserDataDir: null });
  assert.equal(p.name, 'FB Testing'); assert.equal(p.type, 'imported'); assert.equal(p.userDataDir, ud);
  assert.equal(treeHash(ud), before, 'Chrome folder must be untouched');
  assert.throws(() => s.registerExistingProfile({ userDataDir: ud, profileDirectory: 'Profile 3', name: 'Other' }), /already registered/);
  const q = s.registerExistingProfile({ userDataDir: ud, profileDirectory: 'Default', name: 'Main' });
  assert.equal(q.profileDirectory, 'Default');
  assert.throws(() => s.registerExistingProfile({ userDataDir: ud, profileDirectory: 'Profile 99', name: 'x' }), /not found/);
});

test('remove profile deletes only the registry entry - Chrome folders stay on disk', () => {
  const s = new Store(tmp());
  const a = s.createNewProfile('A');
  fs.writeFileSync(path.join(a.userDataDir, 'Cookies'), 'keep-me');
  const root = tmp(); const ud = fakeChrome(path.join(root, 'ud')); const before = treeHash(ud);
  const imp = s.registerExistingProfile({ userDataDir: ud, profileDirectory: 'Default', name: 'Imp' });
  s.removeProfile(a.id); s.removeProfile(imp.id);
  assert.equal(s.listProfiles().length, 0);
  assert.equal(fs.readFileSync(path.join(a.userDataDir, 'Cookies'), 'utf8'), 'keep-me');
  assert.equal(treeHash(ud), before);
});

test('listing workflow: Needs Review -> Draft Ready -> Approved; edits revoke approval; limit enforced', () => {
  const s = new Store(tmp()); const a = s.createNewProfile('A');
  s.saveSettings(a.id, { maxListings: 2 });
  const l = s.createListing(a.id, { title: 'T', description: 'D', price: 5 });
  assert.equal(l.status, 'Needs Review');
  assert.throws(() => s.setListingStatus(a.id, l.id, 'Approved'), /Draft Ready/);
  s.setListingStatus(a.id, l.id, 'Draft Ready');
  assert.equal(s.setListingStatus(a.id, l.id, 'Approved').status, 'Approved');
  assert.equal(s.updateListing(a.id, l.id, { title: 'T2' }).status, 'Needs Review');
  s.createListing(a.id, { title: 'T3', description: 'D', price: 1 });
  assert.throws(() => s.createListing(a.id, { title: 'T4', description: 'D', price: 1 }), /limit/);
  assert.throws(() => s.createListing(a.id, { title: 'x', description: 'D', price: -1 }), /Price/);
  assert.throws(() => s.setListingStatus(a.id, l.id, 'Published'), /Unknown/);
});

test('data persists across Store instances (restart)', () => {
  const dir = tmp(); const s1 = new Store(dir); const a = s1.createNewProfile('A');
  s1.saveProduct(a.id, { name: 'Chair', price: 20 });
  const s2 = new Store(dir);
  assert.equal(s2.listProfiles()[0].name, 'A');
  assert.equal(s2.listProducts(a.id)[0].name, 'Chair');
});

test('config rejects non-facebook start URLs; product validation', () => {
  const s = new Store(tmp());
  assert.throws(() => s.saveConfig({ startUrl: 'https://evil.example.com/' }), /facebook/);
  assert.throws(() => s.saveConfig({ startUrl: 'https://facebook.com.evil.com/' }), /facebook/);
  assert.equal(s.saveConfig({ chromePath: '', startUrl: 'https://www.facebook.com/marketplace/' }).startUrl, 'https://www.facebook.com/marketplace/');
  const a = s.createNewProfile('A');
  assert.throws(() => s.saveProduct(a.id, { name: '', price: 1 }), /required/);
  assert.throws(() => s.saveProduct(a.id, { name: 'x', price: 'abc' }), /Price/);
});

test('corrupt json files do not crash the store', () => {
  const dir = tmp(); const s = new Store(dir); const a = s.createNewProfile('A');
  fs.writeFileSync(path.join(dir, 'profiles.json'), '{not json');
  assert.deepEqual(s.listProfiles(), []);
  fs.writeFileSync(path.join(s.profileDir(a.id), 'products.json'), 'garbage');
  assert.deepEqual(s.listProducts(a.id), []);
});

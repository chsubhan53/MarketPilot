'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { Store, SCHEMA_VERSION } = require('../src/main/store');
const { tmp, fakeChrome, treeHash } = require('./helpers');

/** Builds a data folder exactly as v2 wrote it. */
function v2Layout() {
  const base = tmp('v2-');
  const pid = 'p_0123456789ab';
  const root = path.join(base, 'profiles', pid);
  const chromeDir = fakeChrome(path.join(root, 'chrome'));
  fs.mkdirSync(path.join(root, 'images'), { recursive: true });
  fs.writeFileSync(path.join(root, 'images', 'a.png'), 'png-bytes');
  fs.writeFileSync(path.join(base, 'profiles.json'), JSON.stringify([{ id: pid, name: 'Old Profile', type: 'new', userDataDir: chromeDir, profileDirectory: 'Default', createdAt: '2026-11-20T00:00:00.000Z' }]));
  fs.writeFileSync(path.join(base, 'config.json'), JSON.stringify({ chromePath: 'C:\\Chrome\\chrome.exe', startUrl: 'https://www.facebook.com/marketplace/' }));
  fs.writeFileSync(path.join(root, 'products.json'), JSON.stringify([{ id: 'pr_aaaaaaaaaaaa', name: 'Old Product', price: 9, quantity: 1, images: ['a.png'], createdAt: 'x', updatedAt: 'x' }]));
  fs.writeFileSync(path.join(root, 'listings.json'), JSON.stringify([{ id: 'ls_bbbbbbbbbbbb', title: 'Old listing', description: 'd', price: 9, status: 'Approved', images: [] }]));
  fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ currency: 'EUR' }));
  fs.writeFileSync(path.join(root, 'logs.jsonl'), JSON.stringify({ t: '2026-11-20T00:00:00.000Z', level: 'info', message: 'old log' }) + '\n');
  return { base, pid, root, chromeDir };
}

test('v2 data is backed up, then read unchanged by v3 (profiles, products, listings, settings, logs, config)', () => {
  const { base, pid, chromeDir } = v2Layout();
  const chromeHash = treeHash(chromeDir);
  const s = new Store(base);
  const backup = s.migrateIfNeeded();
  assert.ok(backup && fs.existsSync(backup), 'backup folder created');
  for (const f of ['profiles.json', 'config.json']) assert.ok(fs.existsSync(path.join(backup, f)), f);
  const bp = path.join(backup, 'profiles', pid);
  for (const f of ['products.json', 'listings.json', 'settings.json', 'logs.jsonl']) assert.ok(fs.existsSync(path.join(bp, f)), f);
  assert.ok(!fs.existsSync(path.join(bp, 'chrome')) && !fs.existsSync(path.join(bp, 'images')), 'Chrome data and images are never copied');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(backup, 'profiles.json'), 'utf8'))[0].name, 'Old Profile');
  // v3 reads everything as before
  assert.equal(s.listProfiles()[0].name, 'Old Profile');
  assert.equal(s.listProducts(pid)[0].name, 'Old Product');
  assert.equal(s.listListings(pid)[0].status, 'Approved');
  assert.equal(s.getSettings(pid).currency, 'EUR');
  assert.equal(s.readLogs(pid).some(l => l.message === 'old log'), true);
  assert.equal(s.getConfig().chromePath, 'C:\\Chrome\\chrome.exe');
  assert.equal(s.getConfig().serverPort, 47653, 'new optional setting gets a default');
  assert.equal(treeHash(chromeDir), chromeHash, 'Chrome folder untouched');
  assert.equal(JSON.parse(fs.readFileSync(path.join(base, 'schema.json'), 'utf8')).version, SCHEMA_VERSION);
});

test('migration runs once; saving settings keeps chromePath and serverPort', () => {
  const { base } = v2Layout();
  const s = new Store(base);
  assert.ok(s.migrateIfNeeded());
  assert.equal(s.migrateIfNeeded(), null, 'second start: no new backup');
  assert.equal(fs.readdirSync(path.join(base, 'backups')).length, 1);
  const saved = s.saveConfig({ chromePath: 'D:\\chrome.exe', startUrl: 'https://www.facebook.com/' });
  assert.equal(saved.serverPort, 47653); assert.equal(saved.chromePath, 'D:\\chrome.exe');
});

test('fresh install: no backup needed, schema marker written', () => {
  const base = tmp(); const s = new Store(base);
  assert.equal(s.migrateIfNeeded(), null);
  assert.ok(fs.existsSync(path.join(base, 'schema.json')));
  assert.equal(fs.existsSync(path.join(base, 'backups')), false);
});

test('uploaded image bytes are type-checked and stored per profile', () => {
  const s = new Store(tmp()); const a = s.createNewProfile('A'), b = s.createNewProfile('B');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const name = s.addImageBuffer(a.id, png);
  assert.match(name, /\.png$/); assert.equal(s.listImages(a.id).length, 1); assert.equal(s.listImages(b.id).length, 0);
  assert.throws(() => s.addImageBuffer(a.id, Buffer.from('not an image')), /Unsupported/);
  assert.throws(() => s.addImageBuffer(a.id, Buffer.alloc(0)), /Empty/);
});

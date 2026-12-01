'use strict';
/**
 * Persistent storage. Layout under <baseDir>:
 *   config.json                    global settings (Chrome path ...)
 *   profiles.json                  registry of profiles
 *   app-log.jsonl                  application-level log
 *   profiles/<id>/products.json    per-profile data (isolated by stable profile id)
 *   profiles/<id>/listings.json
 *   profiles/<id>/settings.json
 *   profiles/<id>/logs.jsonl
 *   profiles/<id>/images/          copies of images the user added
 *   profiles/<id>/chrome/          Chrome user-data dir (only for profiles created by MarketPilot)
 * Every per-profile accessor validates the id, so a profile can never read another profile's folder.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { analyzeChromeFolder, normDir } = require('./analyzer');

const ID_RE = /^p_[a-f0-9]{12}$/;
const STATUSES = ['Needs Review', 'Draft Ready', 'Approved'];
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_LOG_BYTES = 1024 * 1024;

const DEFAULT_CONFIG = { chromePath: '', startUrl: 'https://www.facebook.com/marketplace/', serverPort: 47653 };
const SCHEMA_VERSION = 3;
const DEFAULT_PROFILE_SETTINGS = {
  defaultLocation: '', currency: 'USD', maxListings: 20,
  pickupNote: 'Pickup only. Message me to arrange a time.', notes: ''
};

const rid = (prefix) => `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
const str = (v, max) => String(v ?? '').trim().slice(0, max);

class Store {
  constructor(baseDir) {
    this.base = baseDir;
    this.profilesRoot = path.join(baseDir, 'profiles');
    this.regFile = path.join(baseDir, 'profiles.json');
    this.cfgFile = path.join(baseDir, 'config.json');
    this.appLogFile = path.join(baseDir, 'app-log.jsonl');
    fs.mkdirSync(this.profilesRoot, { recursive: true });
  }

  // ---------- low level ----------
  _read(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
  _write(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }


  // ---------- schema / migration ----------
  /**
   * v3 does not change any file format (profiles.json, products.json, listings.json, settings.json, logs.jsonl are
   * read as before; config.json only gains the optional serverPort). Before the first v3 start, the small JSON/log
   * files are copied to <base>/backups/pre-v3-<timestamp>/ . Chrome folders and images are never touched or copied.
   * Returns the backup folder path, or null if nothing had to be done.
   */
  migrateIfNeeded() {
    const marker = path.join(this.base, 'schema.json');
    const cur = this._read(marker, null);
    if (cur && cur.version >= SCHEMA_VERSION) return null;
    let backup = null;
    const hasData = fs.existsSync(this.regFile) || fs.existsSync(this.cfgFile) || fs.existsSync(this.appLogFile);
    if (hasData) {
      backup = path.join(this.base, 'backups', `pre-v3-${new Date().toISOString().replace(/[:.]/g, '-')}`);
      fs.mkdirSync(backup, { recursive: true });
      for (const f of [this.regFile, this.cfgFile, this.appLogFile]) if (fs.existsSync(f)) fs.copyFileSync(f, path.join(backup, path.basename(f)));
      for (const p of this.listProfiles()) {
        const src = this.profileDir(p.id);
        if (!fs.existsSync(src)) continue;
        const dst = path.join(backup, 'profiles', p.id);
        fs.mkdirSync(dst, { recursive: true });
        for (const f of fs.readdirSync(src)) {
          const full = path.join(src, f);
          if (fs.statSync(full).isFile()) fs.copyFileSync(full, path.join(dst, f));   // json + logs only; skips images/ and chrome/
        }
      }
    }
    this._write(marker, { version: SCHEMA_VERSION, migratedAt: new Date().toISOString(), from: cur ? cur.version : (hasData ? 2 : null) });
    if (backup) this.appendLog(null, 'info', `Upgraded to schema v${SCHEMA_VERSION}. Backup of your data: ${backup}`);
    return backup;
  }

  // ---------- global config ----------
  getConfig() { return { ...DEFAULT_CONFIG, ...this._read(this.cfgFile, {}) }; }
  saveConfig(input) {
    const url = str(input?.startUrl, 300) || DEFAULT_CONFIG.startUrl;
    if (!/^https:\/\/([a-z0-9-]+\.)*facebook\.com(\/|$)/i.test(url)) throw new Error('Start URL must be an https://facebook.com address.');
    const cfg = { ...this.getConfig(), chromePath: str(input?.chromePath, 500), startUrl: url };
    this._write(this.cfgFile, cfg);
    return cfg;
  }

  // ---------- profiles ----------
  listProfiles() { const r = this._read(this.regFile, []); return Array.isArray(r) ? r : []; }
  getProfile(id) {
    if (!ID_RE.test(String(id))) throw new Error('Invalid profile id.');
    const p = this.listProfiles().find(x => x.id === id);
    if (!p) throw new Error('Profile not found.');
    return p;
  }
  /** Absolute data dir for a profile id. Throws on anything that is not a registered-style id. */
  profileDir(id) {
    if (!ID_RE.test(String(id))) throw new Error('Invalid profile id.');
    const dir = path.join(this.profilesRoot, id);
    if (path.dirname(dir) !== this.profilesRoot) throw new Error('Invalid profile path.');
    return dir;
  }
  _assertUnique(name, userDataDir, profileDirectory) {
    const list = this.listProfiles();
    if (list.some(p => p.name.toLowerCase() === name.toLowerCase())) throw new Error(`A profile named "${name}" already exists.`);
    const key = normDir(userDataDir) + '|' + profileDirectory.toLowerCase();
    if (list.some(p => normDir(p.userDataDir) + '|' + p.profileDirectory.toLowerCase() === key)) {
      throw new Error('This Chrome profile is already registered in MarketPilot.');
    }
  }
  _cleanName(name) {
    const n = str(name, 60).replace(/[\u0000-\u001f]/g, '');
    if (!n) throw new Error('Profile name is required.');
    return n;
  }

  /** New isolated profile with its own fresh Chrome user-data dir inside MarketPilot's data folder. */
  createNewProfile(name) {
    const clean = this._cleanName(name);
    const id = rid('p');
    const root = this.profileDir(id);
    const userDataDir = path.join(root, 'chrome');
    this._assertUnique(clean, userDataDir, 'Default');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(path.join(root, 'images'), { recursive: true });
    const profile = { id, name: clean, type: 'new', userDataDir, profileDirectory: 'Default', createdAt: new Date().toISOString() };
    this._write(this.regFile, [...this.listProfiles(), profile]);
    this.appendLog(id, 'info', `Profile "${clean}" created with a new isolated Chrome folder.`);
    return profile;
  }

  /** Register an existing Chrome profile in place. The Chrome folder is never copied, moved or modified. */
  registerExistingProfile({ userDataDir, profileDirectory, name }, opts = {}) {
    const a = analyzeChromeFolder(userDataDir, opts);
    if (!a.ok) throw new Error(a.error);
    const dirName = a.profiles.find(p => p.dir === profileDirectory);
    if (!dirName) throw new Error('The chosen Chrome profile was not found in that folder.');
    const clean = this._cleanName(name || dirName.name);
    this._assertUnique(clean, a.userDataDir, dirName.dir);
    const id = rid('p');
    fs.mkdirSync(path.join(this.profileDir(id), 'images'), { recursive: true });
    const profile = { id, name: clean, type: 'imported', userDataDir: a.userDataDir, profileDirectory: dirName.dir, createdAt: new Date().toISOString() };
    this._write(this.regFile, [...this.listProfiles(), profile]);
    this.appendLog(id, 'info', `Existing Chrome profile "${dirName.name}" imported in place (not copied or modified).`);
    return profile;
  }

  renameProfile(id, name) {
    const clean = this._cleanName(name);
    const list = this.listProfiles();
    const p = list.find(x => x.id === id);
    if (!p) throw new Error('Profile not found.');
    if (list.some(x => x.id !== id && x.name.toLowerCase() === clean.toLowerCase())) throw new Error(`A profile named "${clean}" already exists.`);
    p.name = clean;
    this._write(this.regFile, list);
    return p;
  }

  /** Removes the registry entry ONLY. Chrome folders and MarketPilot data stay on disk. */
  removeProfile(id) {
    const p = this.getProfile(id);
    this._write(this.regFile, this.listProfiles().filter(x => x.id !== id));
    this.appendLog(null, 'info', `Profile "${p.name}" removed from MarketPilot. Chrome folder kept at ${p.userDataDir}.`);
    return p;
  }

  // ---------- per-profile collections ----------
  _col(id, name) { return path.join(this.profileDir(id), `${name}.json`); }
  _items(id, name) { const r = this._read(this._col(id, name), []); return Array.isArray(r) ? r : []; }

  getSettings(id) { return { ...DEFAULT_PROFILE_SETTINGS, ...this._read(this._col(id, 'settings'), {}) }; }
  saveSettings(id, input) {
    const max = Number(input?.maxListings);
    const s = {
      defaultLocation: str(input?.defaultLocation, 120),
      currency: str(input?.currency, 5).toUpperCase() || 'USD',
      maxListings: Number.isInteger(max) && max >= 0 && max <= 10000 ? max : DEFAULT_PROFILE_SETTINGS.maxListings,
      pickupNote: str(input?.pickupNote, 300),
      notes: str(input?.notes, 2000)
    };
    this._write(this._col(id, 'settings'), s);
    return s;
  }

  listProducts(id) { return this._items(id, 'products'); }
  saveProduct(id, input) {
    const name = str(input?.name, 150);
    if (!name) throw new Error('Product name is required.');
    const price = Number(input?.price);
    if (!Number.isFinite(price) || price < 0) throw new Error('Price must be a number (0 or more).');
    const qty = Math.max(1, Math.min(9999, parseInt(input?.quantity, 10) || 1));
    const items = this.listProducts(id);
    const now = new Date().toISOString();
    const images = Array.isArray(input?.images) ? input.images.map(i => path.basename(String(i))).slice(0, 10) : [];
    const data = {
      name, brand: str(input?.brand, 80), category: str(input?.category, 80), condition: str(input?.condition, 40),
      price, quantity: qty, location: str(input?.location, 120), description: str(input?.description, 3000), images
    };
    let rec = input?.id ? items.find(x => x.id === input.id) : null;
    if (input?.id && !rec) throw new Error('Product not found.');
    if (rec) Object.assign(rec, data, { updatedAt: now });
    else { rec = { id: rid('pr'), ...data, createdAt: now, updatedAt: now }; items.push(rec); }
    this._write(this._col(id, 'products'), items);
    this.appendLog(id, 'info', `Product "${name}" saved.`);
    return rec;
  }
  deleteProduct(id, productId) {
    const items = this.listProducts(id);
    const p = items.find(x => x.id === productId);
    if (!p) throw new Error('Product not found.');
    this._write(this._col(id, 'products'), items.filter(x => x.id !== productId));
    this.appendLog(id, 'info', `Product "${p.name}" deleted.`);
  }

  listListings(id) { return this._items(id, 'listings'); }
  createListing(id, input) {
    const clean = this._cleanListing(input);   // validate first, then check the limit
    const items = this.listListings(id);
    const max = this.getSettings(id).maxListings;
    if (max > 0 && items.length >= max) throw new Error(`Listing limit reached (${max}). Raise it in Settings or delete a listing.`);
    const now = new Date().toISOString();
    const rec = { id: rid('ls'), ...clean, status: 'Needs Review', createdAt: now, updatedAt: now, approvedAt: null };
    items.push(rec);
    this._write(this._col(id, 'listings'), items);
    this.appendLog(id, 'info', `Listing draft "${rec.title}" created (Needs Review).`);
    return rec;
  }
  _cleanListing(input) {
    const price = Number(input?.price);
    if (!Number.isFinite(price) || price < 0) throw new Error('Price must be a number (0 or more).');
    return {
      productId: str(input?.productId, 40) || null,
      title: str(input?.title, 100), description: str(input?.description, 5000), price,
      category: str(input?.category, 80), condition: str(input?.condition, 40), location: str(input?.location, 120),
      images: Array.isArray(input?.images) ? input.images.map(i => path.basename(String(i))).slice(0, 10) : []
    };
  }
  /** Editing content always sends a listing back to "Needs Review" (an edited listing is never silently approved). */
  updateListing(id, listingId, input) {
    const items = this.listListings(id);
    const rec = items.find(x => x.id === listingId);
    if (!rec) throw new Error('Listing not found.');
    Object.assign(rec, this._cleanListing({ ...rec, ...input }), { status: 'Needs Review', approvedAt: null, updatedAt: new Date().toISOString() });
    this._write(this._col(id, 'listings'), items);
    this.appendLog(id, 'info', `Listing "${rec.title}" edited - back to Needs Review.`);
    return rec;
  }
  setListingStatus(id, listingId, status) {
    if (!STATUSES.includes(status)) throw new Error('Unknown status.');
    const items = this.listListings(id);
    const rec = items.find(x => x.id === listingId);
    if (!rec) throw new Error('Listing not found.');
    if (status === 'Draft Ready' || status === 'Approved') {
      if (!rec.title || !rec.description) throw new Error('A listing needs a title and a description before it can be marked ready.');
    }
    if (status === 'Approved' && rec.status !== 'Draft Ready') throw new Error('Only a "Draft Ready" listing can be approved.');
    rec.status = status;
    rec.approvedAt = status === 'Approved' ? new Date().toISOString() : null;
    rec.updatedAt = new Date().toISOString();
    this._write(this._col(id, 'listings'), items);
    this.appendLog(id, 'info', `Listing "${rec.title}" -> ${status}.`);
    return rec;
  }
  deleteListing(id, listingId) {
    const items = this.listListings(id);
    const rec = items.find(x => x.id === listingId);
    if (!rec) throw new Error('Listing not found.');
    this._write(this._col(id, 'listings'), items.filter(x => x.id !== listingId));
    this.appendLog(id, 'info', `Listing "${rec.title}" deleted.`);
  }

  // ---------- images ----------
  imagesDir(id) { return path.join(this.profileDir(id), 'images'); }
  listImages(id) {
    const dir = this.imagesDir(id);
    let names = [];
    try { names = fs.readdirSync(dir); } catch { /* none yet */ }
    return names.filter(n => IMAGE_EXT.has(path.extname(n).toLowerCase())).map(n => {
      const st = fs.statSync(path.join(dir, n));
      return { name: n, size: st.size, addedAt: st.mtime.toISOString() };
    }).sort((a, b) => b.addedAt.localeCompare(a.addedAt));
  }
  addImages(id, sourcePaths) {
    const dir = this.imagesDir(id);
    fs.mkdirSync(dir, { recursive: true });
    const added = [], skipped = [];
    for (const src of sourcePaths || []) {
      const ext = path.extname(src).toLowerCase();
      let size = 0;
      try { size = fs.statSync(src).size; } catch { skipped.push(`${path.basename(src)} (unreadable)`); continue; }
      if (!IMAGE_EXT.has(ext)) { skipped.push(`${path.basename(src)} (unsupported type)`); continue; }
      if (size > MAX_IMAGE_BYTES) { skipped.push(`${path.basename(src)} (over 15 MB)`); continue; }
      const name = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}${ext}`;
      fs.copyFileSync(src, path.join(dir, name));
      added.push(name);
    }
    if (added.length) this.appendLog(id, 'info', `${added.length} image(s) added.`);
    return { added, skipped };
  }
  /** Save an uploaded image from the browser dashboard. Type is detected from the file's magic bytes, not the file name. */
  addImageBuffer(id, buf) {
    if (!Buffer.isBuffer(buf) || !buf.length) throw new Error('Empty file.');
    if (buf.length > MAX_IMAGE_BYTES) throw new Error('Image is over 15 MB.');
    let ext = null;
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ext = '.jpg';
    else if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ext = '.png';
    else if (buf.slice(0, 4).toString('latin1') === 'GIF8') ext = '.gif';
    else if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') ext = '.webp';
    if (!ext) throw new Error('Unsupported or corrupt image (use JPG, PNG, WEBP or GIF).');
    const dir = this.imagesDir(id);
    fs.mkdirSync(dir, { recursive: true });
    const name = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}${ext}`;
    fs.writeFileSync(path.join(dir, name), buf);
    this.appendLog(id, 'info', 'Image uploaded.');
    return name;
  }
  imagePath(id, name) {
    const base = path.basename(String(name));
    const p = path.join(this.imagesDir(id), base);
    if (!fs.existsSync(p)) throw new Error('Image not found.');
    return p;
  }
  removeImage(id, name) {
    const p = this.imagePath(id, name);
    const base = path.basename(p);
    fs.unlinkSync(p);
    for (const col of ['products', 'listings']) {
      const items = this._items(id, col);
      let changed = false;
      for (const it of items) if (it.images?.includes(base)) { it.images = it.images.filter(i => i !== base); changed = true; }
      if (changed) this._write(this._col(id, col), items);
    }
    this.appendLog(id, 'info', 'Image removed.');
  }

  // ---------- logs ----------
  appendLog(id, level, message) {
    const file = id ? path.join(this.profileDir(id), 'logs.jsonl') : this.appLogFile;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      try { if (fs.statSync(file).size > MAX_LOG_BYTES) fs.renameSync(file, file + '.1'); } catch { /* no file yet */ }
      fs.appendFileSync(file, JSON.stringify({ t: new Date().toISOString(), level, message: String(message).slice(0, 500) }) + '\n');
    } catch { /* logging must never break the app */ }
  }
  _readLogFile(file) {
    let raw = '';
    try { raw = fs.readFileSync(file, 'utf8'); } catch { return []; }
    return raw.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  }
  readLogs(id, limit = 200) {
    const file = id ? path.join(this.profileDir(id), 'logs.jsonl') : this.appLogFile;
    return this._readLogFile(file).slice(-limit).reverse();
  }
  /** Merged logs of all profiles plus app-level, newest first. Used by the Main Command Center only. */
  allLogs(limit = 300) {
    const rows = this.readLogs(null, limit).map(r => ({ ...r, profileId: null, profileName: 'System' }));
    for (const p of this.listProfiles()) for (const r of this.readLogs(p.id, limit)) rows.push({ ...r, profileId: p.id, profileName: p.name });
    return rows.sort((a, b) => b.t.localeCompare(a.t)).slice(0, limit);
  }

  counts(id) {
    const listings = this.listListings(id);
    return {
      products: this.listProducts(id).length,
      listings: listings.length,
      needsReview: listings.filter(l => l.status === 'Needs Review').length,
      draftReady: listings.filter(l => l.status === 'Draft Ready').length,
      approved: listings.filter(l => l.status === 'Approved').length
    };
  }
}

module.exports = { Store, STATUSES, ID_RE, DEFAULT_PROFILE_SETTINGS, SCHEMA_VERSION };

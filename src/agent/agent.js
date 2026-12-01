'use strict';
/* Profile Agent Dashboard UI. Talks only through window.agent (preload-agent.js);
   the main process decides which profile this window may touch. */
const TABS = [
  { id: 'overview', label: 'Overview', icon: 'grid' },
  { id: 'products', label: 'Products', icon: 'box' },
  { id: 'listings', label: 'Listings', icon: 'tag' },
  { id: 'agent', label: 'AI Agent', icon: 'spark' },
  { id: 'images', label: 'Images', icon: 'img' },
  { id: 'logs', label: 'Activity Logs', icon: 'list' },
  { id: 'settings', label: 'Settings', icon: 'gear' }
];
const A = { tab: 'overview', ctx: null, images: [], rendering: false };
const imgUrl = (name) => (A.images.find(i => i.name === name) || {}).url || '';
const thumbs = (names) => (names || []).map(n => imgUrl(n)).filter(Boolean).map(u => `<img class="thumb" src="${esc(u)}" alt="">`).join('');

function renderHeader() {
  const { status } = A.ctx;
  const c = status.chrome;
  $('#pname').textContent = status.name;
  $('#avatar').textContent = status.name.slice(0, 2).toUpperCase();
  document.title = `${status.name} - MarketPilot Agent`;
  const chromeK = c.state === 'running' ? ['ok', 'Chrome running'] : c.state === 'external' ? ['warn', 'Chrome used elsewhere'] : ['idle', 'Chrome closed'];
  const fb = c.state !== 'running' ? ['idle', 'Facebook: not connected'] : !c.connected ? ['warn', 'Facebook: no link'] : c.marketplace ? ['ok', 'Marketplace open'] : c.facebook ? ['ok', 'Facebook open'] : ['warn', 'Facebook: sign in'];
  $('#pills').innerHTML = `<span class="pill ok">Agent running</span><span class="pill ${chromeK[0]}">${chromeK[1]}</span><span class="pill ${fb[0]}">${fb[1]}</span><span class="pill ${status.health.level}">${esc(status.health.label)}</span>`;
}
function renderTabs() {
  $('#tabs').innerHTML = TABS.map(t => `<button class="tab ${t.id === A.tab ? 'active' : ''}" data-tab="${t.id}">${icon(t.icon)}${t.label}</button>`).join('');
}

// ---------------------------------------------------------------- views
async function vOverview() {
  const c = A.ctx.status.counts;
  const logs = (await window.agent.listLogs()).slice(0, 8);
  const card = (l, v) => `<div class="card glass"><span class="eyebrow">${l}</span><strong>${v}</strong></div>`;
  const p = A.ctx.status;
  return `<div class="cards">${card('Products', c.products)}${card('Listings', c.listings)}${card('Needs Review', c.needsReview)}${card('Draft Ready', c.draftReady)}${card('Approved', c.approved)}</div>
    <div class="panel glass"><h3>Getting started</h3>
      <p class="muted">1. Launch Chrome and sign in to Facebook yourself. &nbsp; 2. Add products. &nbsp; 3. Let the AI Agent draft listings. &nbsp; 4. Review, mark Draft Ready, then Approve. &nbsp; 5. Open Marketplace - you review and publish on Facebook yourself.</p>
      <p class="dim mono">Chrome folder: ${esc(p.userDataDir)} · profile: ${esc(p.profileDirectory)}</p></div>
    <div class="panel glass"><h3>Recent activity</h3>${logs.length ? logs.map(l => `<div class="row"><span class="dim mono">${esc(fmtTime(l.t))}</span><span class="lvl-${esc(l.level)}">${esc(l.message)}</span></div>`).join('') : '<p class="muted">Nothing yet.</p>'}</div>`;
}

function productForm(p = {}) {
  const { categories, conditions, settings } = A.ctx;
  const sel = (arr, v) => `<option value="">—</option>${arr.map(x => `<option ${x === v ? 'selected' : ''}>${esc(x)}</option>`).join('')}`;
  const pick = A.images.length ? `<div class="pick">${A.images.map(i => `<label><input type="checkbox" name="img" value="${esc(i.name)}" ${(p.images || []).includes(i.name) ? 'checked' : ''}><img src="${esc(i.url)}" alt=""></label>`).join('')}</div>` : '<p class="dim">No images yet - add some on the Images tab.</p>';
  return `<h3>${p.id ? 'Edit product' : 'Add product'}</h3><input type="hidden" id="pf-id" value="${esc(p.id || '')}">
    <div class="field"><label class="f">Product name *</label><input type="text" id="pf-name" maxlength="150" value="${esc(p.name || '')}"></div>
    <div class="grid2"><div class="field"><label class="f">Brand</label><input type="text" id="pf-brand" maxlength="80" value="${esc(p.brand || '')}"></div>
      <div class="field"><label class="f">Price (${esc(settings.currency)}) *</label><input type="number" id="pf-price" min="0" step="0.01" value="${esc(p.price ?? '')}"></div></div>
    <div class="grid3"><div class="field"><label class="f">Category</label><select id="pf-cat">${sel(categories, p.category)}</select></div>
      <div class="field"><label class="f">Condition</label><select id="pf-cond">${sel(conditions, p.condition)}</select></div>
      <div class="field"><label class="f">Quantity</label><input type="number" id="pf-qty" min="1" max="9999" value="${esc(p.quantity || 1)}"></div></div>
    <div class="field"><label class="f">Location</label><input type="text" id="pf-loc" maxlength="120" placeholder="${esc(settings.defaultLocation || 'City, area')}" value="${esc(p.location || '')}"></div>
    <div class="field"><label class="f">Details (one feature per line)</label><textarea id="pf-desc" maxlength="3000">${esc(p.description || '')}</textarea></div>
    <div class="field"><label class="f">Images</label>${pick}</div>
    <div class="actions"><button class="btn" data-act="close-modal">Cancel</button><button class="btn primary" data-act="save-product">${icon('check')}Save product</button></div>`;
}
async function vProducts() {
  const items = await window.agent.listProducts();
  A.products = items;
  return `<div class="toolbar"><p class="muted">Products stay private to this profile.</p><button class="btn primary" data-act="new-product">${icon('plus')}Add product</button></div>` +
    (items.length ? `<div class="glass"><table class="t"><thead><tr><th>Product</th><th>Category</th><th>Condition</th><th>Price</th><th>Qty</th><th></th></tr></thead><tbody>
    ${items.map(p => `<tr><td><div class="row"><div class="thumbs">${thumbs((p.images || []).slice(0, 1))}</div><div><b>${esc(p.name)}</b><div class="dim">${esc(p.brand)}</div></div></div></td><td>${esc(p.category) || '—'}</td><td>${esc(p.condition) || '—'}</td><td>${esc(fmtPrice(p.price, A.ctx.settings.currency))}</td><td>${p.quantity}</td>
    <td><div class="row"><button class="btn sm" data-act="draft" data-id="${p.id}">${icon('spark')}Draft listing</button><button class="btn sm" data-act="edit-product" data-id="${p.id}">${icon('edit')}</button><button class="btn sm danger" data-act="del-product" data-id="${p.id}">${icon('trash')}</button></div></td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty"><h3>No products yet</h3><p>Add your first product to start drafting listings.</p></div>');
}

function listingForm(l) {
  const { categories, conditions } = A.ctx;
  const sel = (arr, v) => `<option value="">—</option>${arr.map(x => `<option ${x === v ? 'selected' : ''}>${esc(x)}</option>`).join('')}`;
  return `<h3>Edit listing</h3><p class="muted">Saving sends the listing back to <b>Needs Review</b>.</p><input type="hidden" id="lf-id" value="${esc(l.id)}">
    <div class="field"><label class="f">Title (max 100)</label><input type="text" id="lf-title" maxlength="100" value="${esc(l.title)}"></div>
    <div class="grid3"><div class="field"><label class="f">Price</label><input type="number" id="lf-price" min="0" step="0.01" value="${esc(l.price)}"></div>
      <div class="field"><label class="f">Category</label><select id="lf-cat">${sel(categories, l.category)}</select></div>
      <div class="field"><label class="f">Condition</label><select id="lf-cond">${sel(conditions, l.condition)}</select></div></div>
    <div class="field"><label class="f">Location</label><input type="text" id="lf-loc" maxlength="120" value="${esc(l.location)}"></div>
    <div class="field"><label class="f">Description</label><textarea id="lf-desc" maxlength="5000" rows="9">${esc(l.description)}</textarea></div>
    <div class="actions"><button class="btn" data-act="close-modal">Cancel</button><button class="btn primary" data-act="save-listing">${icon('check')}Save</button></div>`;
}
async function vListings() {
  const items = await window.agent.listListings();
  A.listings = items;
  const cur = A.ctx.settings.currency;
  return `<div class="toolbar"><p class="muted">Workflow: Needs Review → Draft Ready → Approved. Nothing is published without your approval.</p></div>` +
    (items.length ? items.slice().reverse().map(l => `<div class="lcard glass">
      <div class="row between"><div class="grow"><h4>${esc(l.title)}</h4><span class="muted">${esc(fmtPrice(l.price, cur))} · ${esc(l.condition) || 'no condition'} · ${esc(l.category) || 'no category'}</span></div>${statusPill(l.status)}</div>
      <div class="desc">${esc(l.description)}</div>
      <div class="row between wrap"><div class="thumbs">${thumbs(l.images)}</div>
      <div class="row wrap">
        <button class="btn sm" data-act="edit-listing" data-id="${l.id}">${icon('edit')}Edit</button>
        ${l.status === 'Needs Review' ? `<button class="btn sm" data-act="status" data-status="Draft Ready" data-id="${l.id}">Mark Draft Ready</button>` : ''}
        ${l.status === 'Draft Ready' ? `<button class="btn sm primary" data-act="status" data-status="Approved" data-id="${l.id}">${icon('check')}Approve</button><button class="btn sm" data-act="status" data-status="Needs Review" data-id="${l.id}">Back to review</button>` : ''}
        ${l.status === 'Approved' ? `<button class="btn sm" data-act="status" data-status="Needs Review" data-id="${l.id}">Revoke approval</button><button class="btn sm primary" data-act="open-mp" data-id="${l.id}">${icon('ext')}Open Marketplace</button>` : ''}
        <button class="btn sm" data-act="copy" data-id="${l.id}">${icon('copy')}Copy text</button>
        <button class="btn sm danger" data-act="del-listing" data-id="${l.id}">${icon('trash')}</button>
      </div></div></div>`).join('')
      : '<div class="empty"><h3>No listings yet</h3><p>Use the AI Agent tab or "Draft listing" on a product.</p></div>');
}

async function vAgent() {
  const products = await window.agent.listProducts();
  return `<div class="panel glass wide"><h3>AI Agent - listing drafter</h3>
    <p class="muted">Pick a product and the agent writes a listing title and description from the details you entered. It works locally with templates (no cloud AI, nothing leaves this PC) and always creates a <b>Needs Review</b> draft. Publishing is never automatic.</p>
    ${products.length ? `<div class="field mt14"><label class="f">Product</label><select id="ag-product">${products.map(p => `<option value="${p.id}">${esc(p.name)} - ${esc(fmtPrice(p.price, A.ctx.settings.currency))}</option>`).join('')}</select></div>
    <button class="btn primary" data-act="agent-draft">${icon('spark')}Generate listing draft</button>` : '<div class="empty"><h3>Add a product first</h3><p>The agent drafts listings from your products.</p></div>'}</div>`;
}

async function vImages() {
  A.images = await window.agent.listImages();
  return `<div class="toolbar"><p class="muted">Copies of your images are stored inside this profile only. Originals are never changed.</p><button class="btn primary" data-act="add-images">${icon('plus')}Add images</button></div>` +
    (A.images.length ? `<div class="igrid">${A.images.map(i => `<div class="icard glass"><img src="${esc(i.url)}" alt=""><div class="row between"><span class="dim">${fmtBytes(i.size)}</span><button class="btn sm danger" data-act="del-image" data-name="${esc(i.name)}">${icon('trash')}</button></div></div>`).join('')}</div>`
      : '<div class="empty"><h3>No images yet</h3><p>JPG, PNG, WEBP or GIF, up to 15 MB each.</p></div>');
}

async function vLogs() {
  const logs = await window.agent.listLogs();
  return logs.length ? `<div class="glass"><table class="t"><thead><tr><th>Time</th><th>Level</th><th>Message</th></tr></thead><tbody>${logs.map(l => `<tr><td class="dim mono">${esc(fmtTime(l.t))}</td><td class="lvl-${esc(l.level)}">${esc(l.level)}</td><td>${esc(l.message)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><h3>No activity yet</h3></div>';
}

function vSettings() {
  const s = A.ctx.settings, p = A.ctx.status;
  return `<div class="panel glass wide"><h3>Profile settings</h3>
    <div class="field"><label class="f">Profile name</label><input type="text" id="st-name" maxlength="60" value="${esc(p.name)}"></div>
    <div class="grid2"><div class="field"><label class="f">Default location</label><input type="text" id="st-loc" maxlength="120" value="${esc(s.defaultLocation)}"></div>
      <div class="field"><label class="f">Currency</label><input type="text" id="st-cur" maxlength="5" value="${esc(s.currency)}"></div></div>
    <div class="field"><label class="f">Max listings for this profile (0 = unlimited)</label><input type="number" id="st-max" min="0" max="10000" value="${esc(s.maxListings)}"></div>
    <div class="field"><label class="f">Closing line added to every draft</label><input type="text" id="st-pick" maxlength="300" value="${esc(s.pickupNote)}"></div>
    <div class="field"><label class="f">Private notes</label><textarea id="st-notes" maxlength="2000">${esc(s.notes)}</textarea></div>
    <button class="btn primary" data-act="save-settings">${icon('check')}Save settings</button>
    <dl class="kv mt14"><dt class="dim">Type</dt><dd>${p.type === 'imported' ? 'Imported Chrome profile (used in place)' : 'New isolated profile'}</dd><dt class="dim">Chrome folder</dt><dd class="mono">${esc(p.userDataDir)}</dd></dl></div>`;
}

// ---------------------------------------------------------------- render
async function render() {
  if (A.rendering) return;
  A.rendering = true;
  try {
    A.ctx = await window.agent.context();
    if (!A.images.length || A.tab !== 'images') A.images = await window.agent.listImages();
    renderHeader(); renderTabs();
    const map = { overview: vOverview, products: vProducts, listings: vListings, agent: vAgent, images: vImages, logs: vLogs, settings: vSettings };
    $('#view').innerHTML = await map[A.tab]();
  } catch (err) { toast(err.message, 'error'); }
  finally { A.rendering = false; }
}
async function softRefresh() {   // header only, so forms and modals are never disturbed
  try { A.ctx = await window.agent.context(); renderHeader(); } catch { /* window closing */ }
}

// ---------------------------------------------------------------- events
const val = (id) => $(id).value;
document.addEventListener('click', async (e) => {
  const tab = e.target.closest('[data-tab]');
  if (tab) { A.tab = tab.dataset.tab; render(); return; }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const id = el.dataset.id;
  switch (el.dataset.act) {
    case 'close-modal': closeModal(); break;
    case 'new-product': A.images = await window.agent.listImages(); openModal(productForm()); break;
    case 'edit-product': A.images = await window.agent.listImages(); openModal(productForm(A.products.find(p => p.id === id))); break;
    case 'save-product': {
      const images = $$('input[name=img]:checked').map(i => i.value);
      const r = await run(el, () => window.agent.saveProduct({
        id: val('#pf-id') || undefined, name: val('#pf-name'), brand: val('#pf-brand'), price: val('#pf-price'), category: val('#pf-cat'),
        condition: val('#pf-cond'), quantity: val('#pf-qty'), location: val('#pf-loc'), description: val('#pf-desc'), images
      }));
      if (r) { closeModal(); toast('Product saved.', 'ok'); render(); }
      break;
    }
    case 'del-product': if (confirm('Delete this product? Listings already drafted from it are kept.')) { await run(el, () => window.agent.deleteProduct(id), 'Product deleted.'); render(); } break;
    case 'draft': case 'agent-draft': {
      const pid = el.dataset.act === 'draft' ? id : val('#ag-product');
      const l = await run(el, () => window.agent.generateListing(pid));
      if (l) { toast('Draft created - review it before approving.', 'ok'); A.tab = 'listings'; render(); }
      break;
    }
    case 'edit-listing': openModal(listingForm(A.listings.find(l => l.id === id))); break;
    case 'save-listing': {
      const r = await run(el, () => window.agent.updateListing(val('#lf-id'), { title: val('#lf-title'), price: val('#lf-price'), category: val('#lf-cat'), condition: val('#lf-cond'), location: val('#lf-loc'), description: val('#lf-desc') }));
      if (r) { closeModal(); toast('Saved - listing is back in Needs Review.', 'ok'); render(); }
      break;
    }
    case 'status': await run(el, () => window.agent.setListingStatus(id, el.dataset.status), `Marked ${el.dataset.status}.`); render(); break;
    case 'del-listing': if (confirm('Delete this listing draft?')) { await run(el, () => window.agent.deleteListing(id), 'Listing deleted.'); render(); } break;
    case 'copy': await run(el, () => window.agent.copyListing(id), 'Listing text copied to clipboard.'); break;
    case 'open-mp': { const r = await run(el, () => window.agent.openMarketplace(id)); if (r && r.opened) toast('Marketplace opened in this profile\'s Chrome. Listing text is on your clipboard - review and publish it yourself.', 'ok', 8000); softRefresh(); break; }
    case 'add-images': { const r = await run(el, () => window.agent.addImages()); if (r) { if (r.added.length) toast(`${r.added.length} image(s) added.`, 'ok'); if (r.skipped.length) toast(`Skipped: ${r.skipped.join(', ')}`, 'error', 8000); render(); } break; }
    case 'del-image': { const r = await run(el, () => window.agent.removeImage(el.dataset.name)); if (r) render(); break; }
    case 'save-settings': {
      const r = await run(el, () => window.agent.saveSettings({ name: val('#st-name'), defaultLocation: val('#st-loc'), currency: val('#st-cur'), maxListings: val('#st-max'), pickupNote: val('#st-pick'), notes: val('#st-notes') }), 'Settings saved.');
      if (r) render();
      break;
    }
  }
});
let timer = null;
window.addEventListener('mp-session-ended', () => {
  clearInterval(timer);
  if ($('#ended')) return;
  const ov = document.createElement('div');
  ov.className = 'overlay'; ov.id = 'ended';
  ov.innerHTML = '<div class="modal"><h3>This dashboard session has ended</h3><p class="muted">The agent was stopped or the Command Center restarted. Open it again from the MarketPilot Command Center with <b>Launch Agent</b> or <b>Open Dashboard</b>. Your products and listings are safe.</p></div>';
  document.body.appendChild(ov);
});

(async function boot() {
  await render();
  window.agent.onState(softRefresh);
  timer = setInterval(() => { if (!document.hidden) softRefresh(); }, 5000);
})();

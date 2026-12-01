'use strict';
/* Main Command Center UI. Talks to the main process only through window.mp (preload.js). */
const VIEWS = [
  { id: 'overview', label: 'Overview', icon: 'grid', sub: 'Workspace' },
  { id: 'profiles', label: 'Profiles', icon: 'users', sub: 'Facebook profiles' },
  { id: 'agents', label: 'Agents', icon: 'bot', sub: 'Agent control' },
  { id: 'products', label: 'Products', icon: 'box', sub: 'All profiles' },
  { id: 'listings', label: 'Listings', icon: 'tag', sub: 'All profiles' },
  { id: 'logs', label: 'Activity Logs', icon: 'list', sub: 'Everything that happened' },
  { id: 'reports', label: 'Reports', icon: 'chart', sub: 'Per-profile summary' },
  { id: 'settings', label: 'Settings', icon: 'gear', sub: 'Chrome & application' }
];
const S = { view: 'overview', profiles: [], system: null, info: null, filter: { profile: '', status: '', level: '' }, rendering: false };

const CHROME_LABEL = { running: ['ok', 'Chrome running'], external: ['warn', 'Used outside MarketPilot'], stopped: ['idle', 'Chrome closed'] };
const chromePill = (c) => { const [k, l] = CHROME_LABEL[c.state]; return `<span class="pill ${k}">${l}</span>`; };
const fbPill = (c) => c.state !== 'running' ? '<span class="pill idle">Facebook: not connected</span>'
  : !c.connected ? '<span class="pill warn">Facebook: no link</span>'
  : c.marketplace ? '<span class="pill ok">Marketplace open</span>' : c.facebook ? '<span class="pill ok">Facebook open</span>' : '<span class="pill warn">Facebook: sign in</span>';
const agentPill = (a) => `<span class="pill ${a.running ? 'ok' : 'idle'}">${a.running ? (a.dashboardOpen ? 'Agent running · dashboard open' : 'Agent running') : 'Agent stopped'}</span>`;
const healthPill = (h) => `<span class="pill ${h.level}">${esc(h.label)}</span>`;

// ------------------------------------------------------------------ data
async function loadState() {
  const st = await window.mp.getState();
  S.profiles = st.profiles; S.system = st.system;
}
const byId = (id) => S.profiles.find(p => p.id === id);
const sum = (k) => S.profiles.reduce((n, p) => n + p.counts[k], 0);

// ------------------------------------------------------------------ nav
function renderNav() {
  $('#nav').innerHTML = VIEWS.map(v => `<button class="nav-item ${v.id === S.view ? 'active' : ''}" data-view="${v.id}">${icon(v.icon)}<span>${v.label}</span>${v.id === 'profiles' ? `<span class="count">${S.profiles.length}</span>` : ''}</button>`).join('');
  const running = S.profiles.filter(p => p.agent.running).length;
  $('#sysline').textContent = `${S.profiles.length} profile${S.profiles.length === 1 ? '' : 's'} · ${running} agent${running === 1 ? '' : 's'} running`;
}

// ------------------------------------------------------------------ views
function meter(label, pct, note) {
  return `<div class="meter"><div class="row between"><span>${label}</span><span class="muted">${note}</span></div><div class="bar"><i data-w="${pct}"></i></div></div>`;
}

async function viewOverview() {
  const logs = (await window.mp.allLogs()).slice(0, 8);
  const sys = S.system || {};
  const chromeRunning = S.profiles.filter(p => p.chrome.state === 'running').length;
  const stat = (label, val, note) => `<div class="stat glass"><span class="eyebrow">${label}</span><strong>${val}</strong><small>${note}</small></div>`;
  return `
    <div class="stats">
      ${stat('Total Profiles', S.profiles.length, 'Registered')}
      ${stat('Active Agents', S.profiles.filter(p => p.agent.running).length, 'Dashboards open')}
      ${stat('Chrome Sessions', chromeRunning, 'Started by MarketPilot')}
      ${stat('Listing Drafts', sum('listings'), 'Across all profiles')}
      ${stat('Needs Review', sum('needsReview'), `${sum('draftReady')} ready · ${sum('approved')} approved`)}
    </div>
    <div class="cols">
      <div class="panel glass"><h3>Recent Activity</h3>
        ${logs.length ? logs.map(l => `<div class="feed-item"><span class="dim" title="${esc(fmtTime(l.t))}">${timeAgo(l.t)}</span><span class="who">${esc(l.profileName)}</span><span class="grow lvl-${esc(l.level)}">${esc(l.message)}</span></div>`).join('') : '<p class="muted">No activity yet.</p>'}
      </div>
      <div class="panel glass"><h3>System Resource Usage</h3>
        ${meter('CPU', sys.cpuPercent || 0, `${sys.cpuPercent || 0}%`)}
        ${meter('Memory', sys.memUsedPercent || 0, `${sys.memTotalMB - sys.memFreeMB || 0} / ${sys.memTotalMB || 0} MB`)}
        <p class="muted">Command Center uses about <b>${sys.appMemoryMB || 0} MB</b>. Each Chrome session adds its own memory - on a 4 GB PC keep only a few profiles open at once.</p>
      </div>
    </div>
    <div class="panel glass"><h3>Profile Health</h3>
      ${S.profiles.length ? S.profiles.map(p => `<div class="health-row"><div><b>${esc(p.name)}</b> <span class="dim">· ${p.type === 'imported' ? 'imported' : 'isolated'}</span></div><div class="row">${chromePill(p.chrome)}${fbPill(p.chrome)}${healthPill(p.health)}</div></div>`).join('') : '<p class="muted">No profiles yet. Click <b>Add Profile</b> to start.</p>'}
    </div>`;
}

function profileCard(p) {
  const c = p.chrome;
  return `<article class="pcard glass">
    <div class="head"><div class="avatar">${esc(p.name.slice(0, 2).toUpperCase())}</div>
      <div class="grow"><h4 class="trunc">${esc(p.name)}</h4><div class="path trunc" title="${esc(p.userDataDir)}">${esc(p.userDataDir)}</div></div>${healthPill(p.health)}</div>
    <div class="tags"><span class="pill info">${p.type === 'imported' ? 'Imported profile' : 'New isolated profile'}</span>${agentPill(p.agent)}${chromePill(c)}${fbPill(c)}</div>
    <div class="nums"><div><b>${p.counts.products}</b>Products</div><div><b>${p.counts.listings}</b>Listings</div><div><b>${p.counts.needsReview}</b>Review</div><div><b>${p.counts.approved}</b>Approved</div></div>
    <div class="btns">
      <button class="btn sm primary" data-act="launch-agent" data-id="${p.id}" ${p.agent.running ? 'disabled' : ''}>${icon('bot')}Launch Agent</button>
      <button class="btn sm" data-act="open-dashboard" data-id="${p.id}" ${p.agent.running ? '' : 'disabled'}>${icon('ext')}Open Dashboard</button>
      <button class="btn sm" data-act="stop" data-id="${p.id}" ${p.agent.running ? '' : 'disabled'}>${icon('stop')}Stop Agent</button>
      <button class="btn sm" data-act="launch" data-id="${p.id}" ${c.state === 'running' ? 'disabled' : ''}>${icon('globe')}Launch Chrome</button>
      <button class="btn sm" data-act="close-chrome" data-id="${p.id}" ${c.state === 'running' ? '' : 'disabled'}>${icon('stop')}Close Chrome</button>
      <button class="btn sm" data-act="reveal" data-id="${p.id}" title="Show the Chrome folder">${icon('folder')}Folder</button>
      <button class="btn sm danger" data-act="remove" data-id="${p.id}">${icon('trash')}Remove</button>
    </div></article>`;
}
function viewProfiles() {
  if (!S.profiles.length) return `<div class="empty"><h3>No profiles yet</h3><p>Add an existing Chrome profile or create a new isolated one.</p><p class="mt14"><button class="btn primary" data-act="add">${icon('plus')}Add Profile</button></p></div>`;
  return `<div class="pgrid">${S.profiles.map(profileCard).join('')}</div>`;
}

function viewAgents() {
  if (!S.profiles.length) return '<div class="empty"><h3>No agents</h3><p>Add a profile first.</p></div>';
  return `<div class="glass"><table class="t"><thead><tr><th>Profile</th><th>Agent</th><th>Chrome</th><th>Facebook</th><th>Controls</th></tr></thead><tbody>
    ${S.profiles.map(p => `<tr><td><b>${esc(p.name)}</b><div class="dim mono">${p.chrome.pid ? `pid ${p.chrome.pid}` : ''}${p.chrome.port ? ` · port ${p.chrome.port}` : ''}</div></td>
      <td>${agentPill(p.agent)}</td><td>${chromePill(p.chrome)}</td><td>${fbPill(p.chrome)}</td>
      <td><div class="row wrap">
        <button class="btn sm" data-act="launch-agent" data-id="${p.id}" ${p.agent.running ? 'disabled' : ''}>${icon('play')}Launch Agent</button>
        <button class="btn sm" data-act="open-dashboard" data-id="${p.id}" ${p.agent.running ? '' : 'disabled'}>${icon('ext')}Open Dashboard</button>
        <button class="btn sm" data-act="stop" data-id="${p.id}" ${p.agent.running ? '' : 'disabled'}>${icon('stop')}Stop</button>
        <button class="btn sm" data-act="restart" data-id="${p.id}">${icon('refresh')}Restart</button>
        <button class="btn sm" data-act="launch" data-id="${p.id}" ${p.chrome.state === 'running' ? 'disabled' : ''}>${icon('globe')}Launch Chrome</button>
        <button class="btn sm" data-act="close-chrome" data-id="${p.id}" ${p.chrome.state === 'running' ? '' : 'disabled'}>Close Chrome</button>
      </div></td></tr>`).join('')}</tbody></table></div>
    <p class="muted mt12">Stop Agent ends the dashboard session and closes only its dashboard tab - Chrome and your Facebook tab stay open. Restart Agent also restarts Chrome when MarketPilot started it. MarketPilot never closes a Chrome it did not start.</p>`;
}

const profileFilter = () => `<select data-filter="profile"><option value="">All profiles</option>${S.profiles.map(p => `<option value="${p.id}" ${S.filter.profile === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`;

async function viewProducts() {
  let rows = await window.mp.allProducts();
  if (S.filter.profile) rows = rows.filter(r => r.profileId === S.filter.profile);
  return `<div class="filters">${profileFilter()}</div>` + (rows.length ? `<div class="glass"><table class="t"><thead><tr><th>Product</th><th>Profile</th><th>Category</th><th>Condition</th><th>Price</th><th>Updated</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td><b>${esc(r.name)}</b><div class="dim">${esc(r.brand)}</div></td><td>${esc(r.profileName)}</td><td>${esc(r.category) || '—'}</td><td>${esc(r.condition) || '—'}</td><td>${esc(fmtPrice(r.price))}</td><td class="dim">${timeAgo(r.updatedAt)}</td></tr>`).join('')}</tbody></table></div>
    <p class="muted mt12">Products belong to one profile each. Open that profile's agent to add or edit them.</p>`
    : '<div class="empty"><h3>No products yet</h3><p>Open a profile\'s Agent Dashboard and add products there.</p></div>');
}

async function viewListings() {
  let rows = await window.mp.allListings();
  if (S.filter.profile) rows = rows.filter(r => r.profileId === S.filter.profile);
  if (S.filter.status) rows = rows.filter(r => r.status === S.filter.status);
  const statusSel = `<select data-filter="status"><option value="">All statuses</option>${['Needs Review', 'Draft Ready', 'Approved'].map(s => `<option ${S.filter.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>`;
  return `<div class="filters">${profileFilter()}${statusSel}</div>` + (rows.length ? `<div class="glass"><table class="t"><thead><tr><th>Title</th><th>Profile</th><th>Price</th><th>Status</th><th>Updated</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td><b>${esc(r.title)}</b></td><td>${esc(r.profileName)}</td><td>${esc(fmtPrice(r.price))}</td><td>${statusPill(r.status)}</td><td class="dim">${timeAgo(r.updatedAt)}</td></tr>`).join('')}</tbody></table></div>`
    : '<div class="empty"><h3>No listings match</h3><p>Listings are drafted and approved inside each profile\'s agent.</p></div>');
}

async function viewLogs() {
  let rows = await window.mp.allLogs();
  if (S.filter.profile) rows = rows.filter(r => r.profileId === S.filter.profile);
  const lvl = `<select data-filter="level"><option value="">All levels</option>${['info', 'warn', 'error'].map(s => `<option ${S.filter.level === s ? 'selected' : ''}>${s}</option>`).join('')}</select>`;
  if (S.filter.level) rows = rows.filter(r => r.level === S.filter.level);
  return `<div class="filters">${profileFilter()}${lvl}</div>` + (rows.length ? `<div class="glass"><table class="t"><thead><tr><th>Time</th><th>Profile</th><th>Level</th><th>Message</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td class="dim mono">${esc(fmtTime(r.t))}</td><td>${esc(r.profileName)}</td><td class="lvl-${esc(r.level)}">${esc(r.level)}</td><td>${esc(r.message)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><h3>No log entries</h3></div>');
}

function viewReports() {
  if (!S.profiles.length) return '<div class="empty"><h3>No data yet</h3><p>Add a profile to see reports.</p></div>';
  const rows = S.profiles.map(p => `<tr><td><b>${esc(p.name)}</b></td><td>${p.counts.products}</td><td>${p.counts.listings}</td><td>${p.counts.needsReview}</td><td>${p.counts.draftReady}</td><td>${p.counts.approved}</td><td>${chromePill(p.chrome)}</td><td>${healthPill(p.health)}</td></tr>`).join('');
  return `<div class="row between mb14"><p class="muted">Snapshot of all profiles right now.</p><button class="btn" data-act="export">${icon('ext')}Export CSV</button></div>
    <div class="glass"><table class="t"><thead><tr><th>Profile</th><th>Products</th><th>Listings</th><th>Needs Review</th><th>Draft Ready</th><th>Approved</th><th>Chrome</th><th>Health</th></tr></thead><tbody>${rows}
    <tr><td><b>Total</b></td><td><b>${sum('products')}</b></td><td><b>${sum('listings')}</b></td><td><b>${sum('needsReview')}</b></td><td><b>${sum('draftReady')}</b></td><td><b>${sum('approved')}</b></td><td></td><td></td></tr></tbody></table></div>`;
}

async function viewSettings() {
  const s = await window.mp.getSettings();
  const ok = s.chrome.path;
  return `<div class="panel glass maxw">
    <h3>Google Chrome</h3>
    ${ok ? `<div class="notice info">Chrome found (${s.chrome.source}): <span class="mono">${esc(s.chrome.path)}</span></div>` : `<div class="notice bad">${esc(s.chrome.error)}</div>`}
    <div class="field"><label class="f">Chrome executable path (leave empty to auto-detect)</label>
      <div class="row"><input type="text" id="set-chrome" value="${esc(s.config.chromePath)}" placeholder="C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"><button class="btn" data-act="browse-chrome">${icon('folder')}Browse</button></div></div>
    <div class="field"><label class="f">Start page for new Chrome sessions (facebook.com only)</label><input type="url" id="set-url" value="${esc(s.config.startUrl)}"></div>
    <button class="btn primary" data-act="save-settings">${icon('check')}Save settings</button>
    <h3 class="mt26">Data</h3>
    <dl class="kv"><dt>Data folder</dt><dd class="mono">${esc(s.dataDir)}</dd><dt>Version</dt><dd>${esc(S.info.version)}</dd><dt>Owner</dt><dd>Hafiz Subhan Ali</dd></dl>
    <p class="muted">Agent dashboards are served locally at <span class="mono">${esc(s.serverOrigin)}</span> (127.0.0.1 only).</p><p class="muted">MarketPilot never uploads passwords, cookies or browser data. Everything stays on this PC.</p></div>`;
}

// ------------------------------------------------------------------ render loop
async function render() {
  if (S.rendering) return;
  S.rendering = true;
  try {
    renderNav();
    const v = VIEWS.find(x => x.id === S.view);
    $('#title').textContent = v.label; $('#eyebrow').textContent = v.sub;
    const map = { overview: viewOverview, profiles: viewProfiles, agents: viewAgents, products: viewProducts, listings: viewListings, logs: viewLogs, reports: viewReports, settings: viewSettings };
    const html = await map[S.view]();
    $('#view').innerHTML = html;
    $$('[data-w]').forEach(el => { el.style.width = Math.min(100, +el.dataset.w) + '%'; });
  } catch (err) { toast(err.message, 'error'); }
  finally { S.rendering = false; }
}
async function refresh() { try { await loadState(); } catch (e) { toast(e.message, 'error'); } if (S.view !== 'settings') await render(); else renderNav(); }

// ------------------------------------------------------------------ Add Profile
function openAddProfile() {
  const ov = openModal(`<h3>Add Profile</h3><p class="muted">Each profile gets its own Chrome session. Its Agent Dashboard opens as a tab in that same Chrome profile.</p>
    <div class="choices">
      <button class="choice" data-act="choose-existing"><div class="big">${icon('folder')}</div><h4>Existing Profile</h4><p>Import a Chrome profile you already use, such as your FB Testing profile. It is used in place and never copied or changed.</p></button>
      <button class="choice" data-act="choose-new"><div class="big">${icon('plus')}</div><h4>Create New Profile</h4><p>Start fresh with a new isolated Chrome folder. You sign in to Facebook yourself.</p></button>
    </div><div class="actions"><button class="btn" data-act="close-modal">Cancel</button></div>`);
  return ov;
}

async function chooseExisting(btn) {
  const r = await run(btn, () => window.mp.pickExisting());
  if (!r || r.canceled) return;
  const a = r.analysis;
  if (!a.ok) {
    openModal(`<h3>Can't use this folder</h3><div class="notice bad">${esc(a.error)}</div><div class="actions"><button class="btn" data-act="choose-existing">Choose another folder</button><button class="btn" data-act="close-modal">Close</button></div>`);
    return;
  }
  const opts = a.profiles.map(p => `<option value="${esc(p.dir)}" ${p.dir === a.selectedProfile ? 'selected' : ''}>${esc(p.name)} (${esc(p.dir)})</option>`).join('');
  const first = a.profiles.find(p => p.dir === a.selectedProfile);
  openModal(`<h3>Import existing Chrome profile</h3>
    <dl class="kv"><dt>Chrome folder</dt><dd class="mono">${esc(a.userDataDir)}</dd></dl>
    ${a.warnings.map(w => `<div class="notice warn">${esc(w)}</div>`).join('')}
    <div class="notice info">The folder is registered in place. MarketPilot does not copy, move, edit or delete anything in it.</div>
    <div class="field"><label class="f">Chrome profile</label><select id="imp-dir" data-user-dir="${esc(a.userDataDir)}">${opts}</select></div>
    <div class="field"><label class="f">Name in MarketPilot</label><input type="text" id="imp-name" maxlength="60" value="${esc(first ? first.name : '')}"></div>
    <div class="actions"><button class="btn" data-act="close-modal">Cancel</button><button class="btn primary" data-act="confirm-existing">${icon('check')}Import &amp; launch agent</button></div>`);
  $('#imp-dir').addEventListener('change', (e) => { const p = a.profiles.find(x => x.dir === e.target.value); if (p) $('#imp-name').value = p.name; });
}

function chooseNew() {
  openModal(`<h3>Create New Profile</h3><p class="muted">A new isolated Chrome folder is created, Chrome opens in its own window, and you sign in to Facebook manually.</p>
    <div class="field mt14"><label class="f">Profile name</label><input type="text" id="new-name" maxlength="60" placeholder="e.g. Facebook Store 2, UK Marketplace"></div>
    <div class="actions"><button class="btn" data-act="close-modal">Cancel</button><button class="btn primary" data-act="confirm-new">${icon('plus')}Create &amp; launch Chrome</button></div>`);
  $('#new-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('[data-act=confirm-new]').click(); });
}

// ------------------------------------------------------------------ events
document.addEventListener('click', async (e) => {
  const link = e.target.closest('[data-link]');
  if (link) { e.preventDefault(); run(null, () => window.mp.openLink(link.dataset.link)); return; }
  const nav = e.target.closest('[data-view]');
  if (nav) { S.view = nav.dataset.view; render(); return; }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const id = el.dataset.id, act = el.dataset.act;
  const after = async () => { await refresh(); };

  switch (act) {
    case 'add': openAddProfile(); break;
    case 'close-modal': closeModal(); break;
    case 'choose-existing': await chooseExisting(el); break;
    case 'choose-new': chooseNew(); break;
    case 'confirm-existing': {
      const sel = $('#imp-dir');
      const r = await run(el, () => window.mp.registerExisting({ userDataDir: sel.dataset.userDir, profileDirectory: sel.value, name: $('#imp-name').value }));
      if (r) {
        closeModal();
        if (r.agentError) toast(`"${r.profile.name}" imported, but the agent could not start: ${r.agentError}`, 'error', 10000);
        else toast(`"${r.profile.name}" imported. Chrome is opening its Facebook tab and dashboard tab.`, 'ok', 7000);
        await after();
      }
      break;
    }
    case 'confirm-new': {
      const r = await run(el, () => window.mp.createNew($('#new-name').value));
      if (r) {
        closeModal();
        if (r.agentError) toast(`Profile created, but Chrome/agent could not start: ${r.agentError}`, 'error', 10000);
        else toast(`"${r.profile.name}" created. Sign in to Facebook in the new Chrome window - the dashboard is in the next tab.`, 'ok', 8000);
        await after();
      }
      break;
    }
    case 'launch-agent': await run(el, () => window.mp.launchAgent(id), 'Agent launched in its Chrome profile.'); await after(); break;
    case 'open-dashboard': await run(el, () => window.mp.openDashboard(id)); await after(); break;
    case 'stop': await run(el, () => window.mp.stopAgent(id), 'Agent stopped. Chrome was left open.'); await after(); break;
    case 'restart': await run(el, () => window.mp.restartAgent(id), 'Agent restarted.'); await after(); break;
    case 'launch': await run(el, () => window.mp.launchChrome(id), 'Chrome launched.'); await after(); break;
    case 'close-chrome': await run(el, () => window.mp.closeChrome(id), 'Chrome closed.'); await after(); break;
    case 'reveal': await run(el, () => window.mp.revealProfile(id)); break;
    case 'remove': { const r = await run(el, () => window.mp.removeProfile(id)); if (r && r.removed) toast('Profile removed. Its Chrome folder was kept.', 'ok'); await after(); break; }
    case 'export': { const r = await run(el, () => window.mp.exportReport()); if (r && r.saved) toast(`Report saved: ${r.path}`, 'ok'); break; }
    case 'browse-chrome': { const p = await run(el, () => window.mp.browseChrome()); if (p) $('#set-chrome').value = p; break; }
    case 'save-settings': {
      const r = await run(el, () => window.mp.saveSettings({ chromePath: $('#set-chrome').value, startUrl: $('#set-url').value }), 'Settings saved.');
      if (r) { S.info = await window.mp.appInfo(); render(); }
      break;
    }
  }
});
document.addEventListener('change', (e) => {
  const f = e.target.closest('[data-filter]');
  if (f) { S.filter[f.dataset.filter] = f.value; render(); }
});
$('#addBtn').addEventListener('click', openAddProfile);
$('#refreshBtn').addEventListener('click', refresh);

// ------------------------------------------------------------------ boot
(async function boot() {
  $$('[data-i]').forEach(s => { s.outerHTML = icon(s.dataset.i); });
  try { S.info = await window.mp.appInfo(); } catch (e) { toast(e.message, 'error'); S.info = { version: '' }; }
  await refresh();
  window.mp.onStateChanged(() => refresh());
  setInterval(() => { if (!document.hidden && !$('#modal-overlay')) refresh(); }, 5000);
  if (S.info.chrome && !S.info.chrome.path) toast(S.info.chrome.error, 'error', 9000);
})();

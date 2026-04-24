/* =========================================================
   CoverArt Manager — Client Application
   ========================================================= */

let scanData = null;
let currentOperationId = null;
let pollTimer = null;
let allFoldersExpanded = false;
let selectedArtBase64 = null;
let treeSelectedFiles = []; // { path, name, artist, album }

// ==========================================
// Theme
// ==========================================
function initTheme() {
  const saved = localStorage.getItem('coverart_theme');
  const pref = saved || (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  setTheme(pref);
}

function setTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('coverart_theme', theme);
  document.getElementById('themeIconSun').style.display = theme === 'dark' ? 'none' : 'block';
  document.getElementById('themeIconMoon').style.display = theme === 'dark' ? 'block' : 'none';
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme') || 'dark';
  setTheme(cur === 'dark' ? 'light' : 'dark');
}

// ==========================================
// Utilities
// ==========================================
async function api(method, path, body = null) {
  const opts = { method, headers: { 'Content-Type': 'application/json' } };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(`/api${path}`, opts);
  return res.json();
}

function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const sign = bytes < 0 ? '−' : bytes > 0 ? '+' : '';
  const abs = Math.abs(bytes);
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(abs) / Math.log(1024));
  return `${sign}${(abs / Math.pow(1024, i)).toFixed(2)} ${sizes[i]}`;
}

function formatBytesPlain(bytes) {
  if (bytes === 0) return '0 B';
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(Math.abs(bytes)) / Math.log(1024));
  return `${(Math.abs(bytes) / Math.pow(1024, i)).toFixed(2)} ${sizes[i]}`;
}

function esc(str) { const d = document.createElement('div'); d.textContent = str || ''; return d.innerHTML; }
function truncate(str, len) { return !str ? '' : str.length > len ? str.slice(0, len) + '…' : str; }
function timeNow() { return new Date().toLocaleTimeString('en-US', { hour12: false }); }
function show(id) { document.getElementById(id).style.display = ''; }
function hide(id) { document.getElementById(id).style.display = 'none'; }

// ==========================================
// Tab Navigation
// ==========================================
function switchTab(tab) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.tab-page').forEach(p => p.classList.remove('active'));
  document.getElementById(`tabBtn${tab.charAt(0).toUpperCase() + tab.slice(1)}`).classList.add('active');
  document.getElementById({ auto: 'tabAuto', remove: 'tabRemove', manual: 'tabManual' }[tab]).classList.add('active');
  if (typeof saveSession === 'function') saveSession();
}

// ==========================================
// AUTO SCAN
// ==========================================
async function startScan() {
  const raw = document.getElementById('folderPaths').value.trim();
  if (!raw) return showError('scanSection', 'Please enter at least one folder path');

  const paths = raw.split('\n').map(p => p.trim()).filter(Boolean);
  if (!paths.length) return showError('scanSection', 'Please enter at least one folder path');

  const btn = document.getElementById('scanBtn');
  btn.disabled = true;
  document.getElementById('scanStatus').style.display = 'flex';
  hide('analysisSection'); hide('processSection'); hide('progressSection'); hide('reportSection');

  try {
    // Scan each path and merge results
    let allFolders = [];
    const mergedSummary = {
      totalFolders: 0, uniformFolders: 0, mixedFolders: 0,
      totalTracks: 0, tracksWithArt: 0, tracksWithoutArt: 0, foldersWithArt: 0,
    };

    for (let i = 0; i < paths.length; i++) {
      document.getElementById('scanStatusText').textContent = `Scanning ${i + 1}/${paths.length}: ${truncate(paths[i], 50)}`;
      const data = await api('POST', '/scan', { path: paths[i] });
      if (data.error) throw new Error(`${paths[i]}: ${data.error}`);

      allFolders = allFolders.concat(data.folders);
      for (const key of Object.keys(mergedSummary)) {
        mergedSummary[key] += data.summary[key] || 0;
      }
    }

    scanData = { success: true, summary: mergedSummary, folders: allFolders, paths };
    renderAnalysis(scanData);
    hide('scanStatus');
    btn.disabled = false;
  } catch (err) {
    hide('scanStatus');
    btn.disabled = false;
    showError('scanSection', `Scan failed: ${err.message}`);
  }
}

function renderAnalysis(data) {
  const { summary, folders } = data;
  document.getElementById('analysisSummary').innerHTML = `
    <div class="summary-card"><div class="summary-value">${summary.totalFolders}</div><div class="summary-label">Folders</div></div>
    <div class="summary-card green"><div class="summary-value">${summary.uniformFolders}</div><div class="summary-label">Albums</div></div>
    <div class="summary-card amber"><div class="summary-value">${summary.mixedFolders}</div><div class="summary-label">Mixed</div></div>
    <div class="summary-card"><div class="summary-value">${summary.totalTracks}</div><div class="summary-label">Tracks</div></div>
    <div class="summary-card green"><div class="summary-value">${summary.tracksWithArt}</div><div class="summary-label">With Art</div></div>
    <div class="summary-card red"><div class="summary-value">${summary.tracksWithoutArt}</div><div class="summary-label">Missing</div></div>`;

  let html = '';
  for (const f of folders) {
    const art = f.needsEmbeddedArt === 0 ? { cls: 'has-art', t: 'All have art' } : f.needsEmbeddedArt === f.totalTracks ? { cls: 'missing-art', t: 'None have art' } : { cls: 'partial-art', t: `${f.needsEmbeddedArt} missing` };
    const info = f.primaryAlbum ? `${esc(f.primaryArtist)} — ${esc(f.primaryAlbum)}` : `${f.albums.length} album(s)`;
    html += `<div class="folder-item"><div class="folder-header" onclick="this.closest('.folder-item').classList.toggle('expanded')">
      <svg class="folder-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>
      <span class="folder-type-badge ${f.classification}">${f.classification === 'uniform' ? '♪ Album' : '⚡ Mixed'}</span>
      <span class="folder-name" title="${esc(f.path)}">${esc(f.name)}</span>
      <div class="folder-meta"><span>${esc(truncate(info, 28))}</span><span>${f.totalTracks} trk</span><span class="art-indicator ${art.cls}" title="${art.t}"></span></div>
    </div><div class="folder-details">${renderFolderDetails(f)}</div></div>`;
  }
  document.getElementById('folderList').innerHTML = html;
  show('analysisSection'); show('processSection');
}

function renderFolderDetails(f) {
  let h = '';
  if (f.coverArtFiles.length) h += `<div style="margin-bottom:6px;font-size:0.73rem;color:var(--text-3)">📁 ${f.coverArtFiles.map(c => `${esc(c.name)} (${formatBytesPlain(c.size)})`).join(', ')}</div>`;
  h += '<table class="track-table"><thead><tr><th>File</th><th>Artist</th><th>Album</th><th>Art</th><th>Size</th></tr></thead><tbody>';
  for (const t of f.tracks) {
    const ic = t.hasEmbeddedArt ? '<span style="color:var(--green)">✓</span>' : '<span style="color:var(--red)">✗</span>';
    h += `<tr><td title="${esc(t.name)}">${esc(truncate(t.name, 32))}</td><td>${esc(truncate(t.artist, 22))}</td><td>${esc(truncate(t.album, 22))}</td><td>${ic}</td><td class="size-cell">${formatBytesPlain(t.size)}</td></tr>`;
  }
  return h + '</tbody></table>';
}

function toggleAllFolders() {
  allFoldersExpanded = !allFoldersExpanded;
  document.querySelectorAll('.folder-item').forEach(i => i.classList.toggle('expanded', allFoldersExpanded));
  document.getElementById('toggleAllText').textContent = allFoldersExpanded ? 'Collapse All' : 'Expand All';
}

// --- Processing ---
async function startProcessing() {
  const raw = document.getElementById('folderPaths').value.trim();
  const paths = raw.split('\n').map(p => p.trim()).filter(Boolean);
  if (!paths.length) return;
  const overwrite = document.getElementById('overwriteToggle').checked;
  const embedInFiles = document.getElementById('embedToggle').checked;
  const saveFolderArt = document.getElementById('folderArtToggle').checked;

  if (!embedInFiles && !saveFolderArt) {
    return showError('processSection', 'Enable at least one option: Embed in Files or Save as Folder Art');
  }

  document.getElementById('processBtn').disabled = true;
  document.getElementById('cancelBtn').style.display = 'inline-flex';
  show('progressSection');
  document.getElementById('progressLog').innerHTML = `<div class="log-entry info"><span class="log-time">${timeNow()}</span><span class="log-message">Starting processing for ${paths.length} folder(s)...</span></div>`;

  try {
    const data = await api('POST', '/process', { path: paths[0], paths, overwrite, embedInFiles, saveFolderArt });
    if (data.error) throw new Error(data.error);
    currentOperationId = data.operationId;
    saveSession();
    startPolling();
  } catch (err) {
    document.getElementById('processBtn').disabled = false;
    document.getElementById('cancelBtn').style.display = 'none';
    addLog('error', `Failed: ${err.message}`);
  }
}

// --- Cancel ---
async function cancelOperation() {
  if (!currentOperationId) return;
  try {
    await api('POST', `/cancel/${currentOperationId}`);
    addLog('warn', 'Cancellation requested — stopping after current file...');
    document.getElementById('cancelBtn').disabled = true;
    document.getElementById('cancelBtn').textContent = 'Cancelling...';
  } catch (err) {
    addLog('error', `Cancel failed: ${err.message}`);
  }
}

function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    try {
      const s = await api('GET', `/status/${currentOperationId}`);
      const p = s.progress;
      document.getElementById('phaseBadge').textContent = { scanning:'Scanning', analyzing:'Analyzing', processing:'Processing', report:'Report' }[p.phase] || p.phase;
      document.getElementById('progressFill').style.width = `${p.percentage}%`;
      document.getElementById('progressPercent').textContent = `${p.percentage}%`;
      let d = '';
      if (p.phase === 'scanning') d = `Folder ${p.foldersProcessed}/${p.totalFolders}${p.currentFolder ? ': ' + truncate(p.currentFolder, 40) : ''}`;
      else if (p.phase === 'processing') d = p.currentFile || `${p.filesProcessed}/${p.totalFiles} files`;
      else if (p.phase === 'report') d = 'Generating report...';
      document.getElementById('progressDetail').textContent = d;

      if (['completed', 'error', 'cancelled'].includes(s.status)) {
        clearInterval(pollTimer); pollTimer = null;
        document.getElementById('processBtn').disabled = false;
        document.getElementById('cancelBtn').style.display = 'none';
        document.getElementById('cancelBtn').disabled = false;
        document.getElementById('cancelBtn').innerHTML = '✕ Cancel';
        if (s.status === 'error') { addLog('error', s.error); return; }
        if (s.status === 'cancelled') { addLog('info', 'Operation cancelled.'); return; }
        addLog('success', 'Completed!');
        if (s.hasReport) { try { renderReport(await api('GET', `/report/${currentOperationId}`)); } catch(e) { addLog('error', e.message); } }
      }
    } catch(e) { console.error(e); }
  }, 800);
}


function addLog(type, msg) {
  const log = document.getElementById('progressLog');
  const e = document.createElement('div');
  e.className = `log-entry ${type}`;
  e.innerHTML = `<span class="log-time">${timeNow()}</span><span class="log-message">${esc(msg)}</span>`;
  log.appendChild(e); log.scrollTop = log.scrollHeight;
}

// --- Report ---
function renderReport(report) {
  const s = report.summary;
  let h = '';
  if (report.durationFormatted) h += `<div class="report-duration">Completed in ${report.durationFormatted}</div>`;
  h += `<div class="report-summary-grid">
    <div class="report-stat"><div class="report-stat-value">${s.totalFolders}</div><div class="report-stat-label">Folders</div></div>
    <div class="report-stat"><div class="report-stat-value">${s.totalTracks}</div><div class="report-stat-label">Tracks</div></div>
    <div class="report-stat green"><div class="report-stat-value">${s.tracksEmbedded||0}</div><div class="report-stat-label">Embedded</div></div>
    <div class="report-stat"><div class="report-stat-value">${s.tracksReplaced||0}</div><div class="report-stat-label">Replaced</div></div>
    <div class="report-stat amber"><div class="report-stat-value">${s.tracksSkipped||0}</div><div class="report-stat-label">Skipped</div></div>
    <div class="report-stat red"><div class="report-stat-value">${s.tracksErrored||0}</div><div class="report-stat-label">Errors</div></div></div>`;
  if (!report.dryRun) {
    h += `<div class="report-summary-grid" style="grid-template-columns:repeat(3,1fr)">
      <div class="report-stat"><div class="report-stat-value" style="font-size:1rem;color:var(--text-2)">${s.totalSizeBeforeFormatted||formatBytesPlain(s.totalSizeBefore||0)}</div><div class="report-stat-label">Before</div></div>
      <div class="report-stat"><div class="report-stat-value" style="font-size:1rem">${s.totalSizeAfterFormatted||formatBytesPlain(s.totalSizeAfter||0)}</div><div class="report-stat-label">After</div></div>
      <div class="report-stat amber"><div class="report-stat-value" style="font-size:1rem">${s.totalSizeDeltaFormatted||formatBytes(s.totalSizeDelta||0)}</div><div class="report-stat-label">Delta</div></div></div>`;
  }
  document.getElementById('reportSummary').innerHTML = h;

  let dh = '';
  for (const f of (report.folders || [])) {
    const delta = f.sizeDelta || 0;
    dh += `<div class="report-folder"><div class="report-folder-header" onclick="this.closest('.report-folder').classList.toggle('expanded');this.querySelector('.folder-chevron').style.transform=this.closest('.report-folder').classList.contains('expanded')?'rotate(90deg)':''">
      <svg class="folder-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:13px;height:13px;flex-shrink:0;color:var(--text-4);transition:transform 0.12s"><polyline points="9 18 15 12 9 6"/></svg>
      <span class="folder-type-badge ${f.classification}">${f.classification==='uniform'?'♪':'⚡'}</span>
      <span class="report-folder-name" title="${esc(f.path)}">${esc(f.name)}</span>
      <div class="report-folder-stats">${(f.embedded||0)>0?`<span class="stat-embedded">✓ ${f.embedded}</span>`:''}${(f.errors||0)>0?`<span class="stat-error">✗ ${f.errors}</span>`:''}<span class="size-delta ${delta>0?'positive':delta<0?'negative':'zero'}">${formatBytes(delta)}</span></div>
    </div><div class="report-folder-body">${renderReportBody(f)}</div></div>`;
  }
  document.getElementById('reportDetails').innerHTML = dh;
  show('reportSection');
  document.getElementById('reportSection').scrollIntoView({ behavior: 'smooth' });
}

function renderReportBody(f) {
  let h = '';
  if (f.operations?.length) { h += '<div class="operations-list">'; for (const o of f.operations) h += `<div class="operation-item"><span>${{artFound:'🎨',noArtFound:'❌',folderArtCreated:'💾',folderArtRenamed:'📁'}[o.type]||'•'}</span><span>${esc(o.detail)}</span></div>`; h += '</div>'; }
  if (f.files?.length) {
    h += '<table class="report-file-table"><thead><tr><th>File</th><th>Artist</th><th>Album</th><th>Before</th><th>After</th><th>Action</th><th>Source</th><th>Size Before</th><th>Size After</th><th>Δ</th></tr></thead><tbody>';
    for (const file of f.files) {
      const d = file.sizeAfter - file.sizeBefore;
      h += `<tr><td title="${esc(file.name)}">${esc(truncate(file.name,26))}</td><td>${esc(truncate(file.artist,16))}</td><td>${esc(truncate(file.album,16))}</td>
        <td>${file.hadEmbeddedArt?'<span style="color:var(--green)">✓</span>':'<span style="color:var(--red)">✗</span>'}</td>
        <td>${file.hasEmbeddedArtAfter?'<span style="color:var(--green)">✓</span>':'<span style="color:var(--red)">✗</span>'}</td>
        <td><span class="action-badge ${file.action}">${file.action}</span></td>
        <td style="font-size:0.68rem;color:var(--text-4)">${esc(truncate(file.source||'',16))}</td>
        <td class="size-cell">${formatBytesPlain(file.sizeBefore)}</td><td class="size-cell">${formatBytesPlain(file.sizeAfter)}</td>
        <td class="size-delta ${d>0?'positive':d<0?'negative':'zero'}">${formatBytes(d)}</td></tr>`;
    }
    h += '</tbody></table>';
  }
  return h;
}

async function downloadCSV() { if (currentOperationId) window.open(`/api/report/${currentOperationId}/csv`, '_blank'); }
async function downloadJSON() {
  if (!currentOperationId) return;
  const r = await api('GET', `/report/${currentOperationId}`);
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' }));
  a.download = 'coverart-report.json'; a.click();
}

// ==========================================
// REMOVE ART
// ==========================================
async function startRemoveArt() {
  const folderPath = document.getElementById('removeFolder').value.trim();
  if (!folderPath) return showError('tabRemove', 'Please enter a folder path');
  const removeEmbedded = document.getElementById('removeEmbeddedToggle').checked;
  const removeExternal = document.getElementById('removeExternalToggle').checked;
  if (!removeEmbedded && !removeExternal) return showError('tabRemove', 'Select at least one option');

  document.getElementById('removeBtn').disabled = true;
  document.getElementById('removeStatus').style.display = 'flex';
  document.getElementById('removeResult').innerHTML = '';

  try {
    const data = await api('POST', '/remove-art', { path: folderPath, removeEmbedded, removeExternal });
    hide('removeStatus'); document.getElementById('removeBtn').disabled = false;
    if (data.error) throw new Error(data.error);
    const r = data.report; const delta = r.totalSizeDelta || 0;
    let h = `<div class="success-message" style="margin-top:1rem">✓ Done — ${r.embeddedRemoved} embedded removed, ${r.externalRenamed} external renamed</div>
      <div class="report-summary-grid" style="margin-top:1rem"><div class="report-stat"><div class="report-stat-value">${r.foldersProcessed}</div><div class="report-stat-label">Folders</div></div><div class="report-stat"><div class="report-stat-value">${r.filesProcessed}</div><div class="report-stat-label">Files</div></div><div class="report-stat red"><div class="report-stat-value">${r.embeddedRemoved}</div><div class="report-stat-label">Art Removed</div></div><div class="report-stat amber"><div class="report-stat-value">${r.externalRenamed}</div><div class="report-stat-label">Renamed</div></div></div>
      <div class="report-summary-grid" style="grid-template-columns:repeat(3,1fr);margin-top:0.5rem"><div class="report-stat"><div class="report-stat-value" style="font-size:1rem;color:var(--text-2)">${formatBytesPlain(r.totalSizeBefore)}</div><div class="report-stat-label">Before</div></div><div class="report-stat"><div class="report-stat-value" style="font-size:1rem">${formatBytesPlain(r.totalSizeAfter)}</div><div class="report-stat-label">After</div></div><div class="report-stat green"><div class="report-stat-value" style="font-size:1rem">${formatBytes(delta)}</div><div class="report-stat-label">Saved</div></div></div>`;
    if (r.files.length) {
      h += '<div style="margin-top:1rem"><table class="report-file-table"><thead><tr><th>File</th><th>Action</th><th>Size Before</th><th>Size After</th><th>Δ</th></tr></thead><tbody>';
      for (const f of r.files) { const d = f.sizeAfter - f.sizeBefore; h += `<tr><td>${esc(truncate(f.name,38))}</td><td><span class="action-badge ${f.action}">${f.action}</span></td><td class="size-cell">${formatBytesPlain(f.sizeBefore)}</td><td class="size-cell">${formatBytesPlain(f.sizeAfter)}</td><td class="size-delta ${d<0?'negative':d>0?'positive':'zero'}">${formatBytes(d)}</td></tr>`; }
      h += '</tbody></table></div>';
    }
    document.getElementById('removeResult').innerHTML = h;
  } catch (err) {
    hide('removeStatus'); document.getElementById('removeBtn').disabled = false;
    showError('tabRemove', `Remove failed: ${err.message}`);
  }
}

// ==========================================
// MANUAL ART — Tree View
// ==========================================
async function browseTree() {
  const treePath = document.getElementById('treePath').value.trim();
  if (!treePath) return;
  const container = document.getElementById('treeContainer');
  container.style.display = 'block';
  container.innerHTML = '<div class="tree-loading"><div class="spinner"></div>Loading...</div>';

  try {
    const data = await api('POST', '/browse', { path: treePath });
    if (data.error) throw new Error(data.error);
    container.innerHTML = renderTreeChildren(data.children, 0, data.path);
    treeSelectedFiles = [];
    updateTreeSelection();
    show('manualArtSection');
  } catch (err) {
    container.innerHTML = `<div class="error-message" style="margin:8px">${esc(err.message)}</div>`;
  }
}

function renderTreeChildren(children, depth, parentPath) {
  if (!children.length) return '<div class="tree-loading" style="color:var(--text-4)">No audio files or folders found</div>';

  let h = '';
  for (const c of children) {
    if (c.type === 'folder') {
      h += `<div class="tree-node" data-path="${esc(c.path)}" data-type="folder">
        <div class="tree-row" style="padding-left:${10 + depth * 20}px">
          <input type="checkbox" onchange="toggleTreeFolder(this)" data-path="${esc(c.path)}">
          <svg class="tree-toggle" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" onclick="expandTreeFolder(this)"><polyline points="9 18 15 12 9 6"/></svg>
          <span class="tree-icon">📁</span>
          <span class="tree-label">${esc(c.name)}</span>
          <span class="tree-meta">${c.audioCount} files</span>
        </div>
        <div class="tree-children"></div>
      </div>`;
    } else {
      const artCls = c.hasEmbeddedArt ? 'has' : 'missing';
      h += `<div class="tree-node" data-path="${esc(c.path)}" data-type="file" data-artist="${esc(c.artist)}" data-album="${esc(c.album)}">
        <div class="tree-row" style="padding-left:${10 + depth * 20}px">
          <input type="checkbox" onchange="toggleTreeFile(this)" data-path="${esc(c.path)}" data-name="${esc(c.name)}" data-artist="${esc(c.artist)}" data-album="${esc(c.album)}">
          <svg class="tree-toggle hidden" viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>
          <span class="tree-icon">🎵</span>
          <span class="tree-label" title="${esc(c.artist)} — ${esc(c.album)}">${esc(c.name)}</span>
          <span class="tree-art-dot ${artCls}" title="${c.hasEmbeddedArt ? 'Has art' : 'No art'}"></span>
          <span class="tree-meta">${formatBytesPlain(c.size)}</span>
        </div>
      </div>`;
    }
  }
  return h;
}

async function expandTreeFolder(toggleEl) {
  const node = toggleEl.closest('.tree-node');
  const childrenContainer = node.querySelector('.tree-children');

  if (node.classList.contains('open')) {
    node.classList.remove('open');
    toggleEl.classList.remove('expanded');
    return;
  }

  // Load if empty
  if (!childrenContainer.innerHTML.trim()) {
    const folderPath = node.dataset.path;
    childrenContainer.innerHTML = '<div class="tree-loading"><div class="spinner"></div></div>';
    node.classList.add('open');
    toggleEl.classList.add('expanded');

    try {
      const data = await api('POST', '/browse', { path: folderPath });
      if (data.error) throw new Error(data.error);
      const depth = getTreeDepth(node) + 1;
      childrenContainer.innerHTML = renderTreeChildren(data.children, depth, folderPath);

      // If folder checkbox is checked, check all children
      const folderCb = node.querySelector(':scope > .tree-row > input[type="checkbox"]');
      if (folderCb?.checked) {
        childrenContainer.querySelectorAll('input[type="checkbox"]').forEach(cb => {
          cb.checked = true;
          if (cb.dataset.name) registerFile(cb, true);
        });
      }
    } catch (err) {
      childrenContainer.innerHTML = `<div class="tree-loading" style="color:var(--red)">${esc(err.message)}</div>`;
    }
  } else {
    node.classList.add('open');
    toggleEl.classList.add('expanded');
  }
}

function getTreeDepth(node) {
  let depth = 0; let el = node.parentElement;
  while (el) {
    if (el.classList?.contains('tree-children')) depth++;
    el = el.parentElement;
  }
  return depth;
}

function toggleTreeFolder(cb) {
  const node = cb.closest('.tree-node');
  const childCbs = node.querySelectorAll('.tree-children input[type="checkbox"]');
  childCbs.forEach(c => {
    c.checked = cb.checked;
    if (c.dataset.name) registerFile(c, cb.checked);
  });

  // Also load and expand if checking and not yet loaded
  if (cb.checked && !node.classList.contains('open')) {
    const toggle = node.querySelector('.tree-toggle');
    expandTreeFolder(toggle);
  }
  updateTreeSelection();
}

function toggleTreeFile(cb) {
  registerFile(cb, cb.checked);
  updateTreeSelection();
}

function registerFile(cb, add) {
  const path = cb.dataset.path;
  if (add) {
    if (!treeSelectedFiles.find(f => f.path === path)) {
      treeSelectedFiles.push({
        path,
        name: cb.dataset.name,
        artist: cb.dataset.artist,
        album: cb.dataset.album,
      });
    }
  } else {
    treeSelectedFiles = treeSelectedFiles.filter(f => f.path !== path);
  }
}

function updateTreeSelection() {
  const info = document.getElementById('treeSelectedInfo');
  const count = treeSelectedFiles.length;
  if (count > 0) {
    info.style.display = 'flex';
    document.getElementById('treeSelectedCount').textContent = `${count} file${count > 1 ? 's' : ''} selected`;
    show('manualArtSection');
    // Update auto-fetch metadata hint
    const combos = getUniqueCombos();
    const meta = document.getElementById('autoFetchMeta');
    if (meta) meta.textContent = `${combos.length} unique album${combos.length > 1 ? 's' : ''} detected`;
  } else {
    info.style.display = 'none';
  }
}

function getUniqueCombos() {
  const seen = new Map();
  for (const f of treeSelectedFiles) {
    if (!f.artist && !f.album) continue;
    const key = `${(f.artist||'').toLowerCase()}|||${(f.album||'').toLowerCase()}`;
    if (!seen.has(key)) seen.set(key, { artist: f.artist, album: f.album, count: 0 });
    seen.get(key).count++;
  }
  return [...seen.values()].sort((a, b) => b.count - a.count);
}

// --- Auto-Fetch Art ---
let autoFetchCounter = 0;

async function autoFetchArt() {
  if (!treeSelectedFiles.length) return showError('manualArtSection', 'Select files from the tree first');

  const combos = getUniqueCombos();
  if (!combos.length) return showError('manualArtSection', 'Selected files have no artist/album metadata to search');

  const resultsDiv = document.getElementById('autoFetchResults');
  const statusDiv = document.getElementById('autoFetchStatus');
  const statusText = document.getElementById('autoFetchStatusText');
  document.getElementById('autoFetchBtn').disabled = true;
  statusDiv.style.display = 'flex';
  resultsDiv.innerHTML = '';
  autoFetchCounter++;
  const thisRun = autoFetchCounter;

  let allHtml = '';
  let idx = 0;

  for (let ci = 0; ci < combos.length; ci++) {
    const combo = combos[ci];
    if (thisRun !== autoFetchCounter) return; // cancelled by new run
    statusText.textContent = `Searching ${ci + 1}/${combos.length}: ${combo.artist} — ${combo.album}`;

    try {
      const data = await api('POST', '/search-art', { artist: combo.artist, album: combo.album });
      if (data.error || !data.results.length) {
        allHtml += `<div style="margin-bottom:1.25rem">
          <div style="font-size:0.8rem;font-weight:600;color:var(--text-2);margin-bottom:0.4rem">${esc(combo.artist)} — ${esc(combo.album)} <span style="color:var(--text-4);font-weight:400">(${combo.count} track${combo.count>1?'s':''})</span></div>
          <div style="color:var(--text-4);font-size:0.78rem;padding:0.5rem 0">No results found</div></div>`;
        continue;
      }

      allHtml += `<div style="margin-bottom:1.25rem">
        <div style="font-size:0.8rem;font-weight:600;color:var(--text-2);margin-bottom:0.4rem">${esc(combo.artist)} — ${esc(combo.album)} <span style="color:var(--text-4);font-weight:400">(${combo.count} track${combo.count>1?'s':''})</span></div>
        <div class="art-results-grid">`;

      for (const r of data.results) {
        const cardId = `autoArt${idx}`;
        allHtml += `<div class="art-result-card" onclick="selectAutoResult('${cardId}')" id="${cardId}" data-base64="${r.base64}">
          <img class="art-result-img" src="data:${r.mime};base64,${r.base64}" alt="${esc(r.source)}">
          <div class="art-result-source">${esc(r.source)} · ${r.width}×${r.height}</div></div>`;
        idx++;
      }
      allHtml += '</div></div>';
    } catch (err) {
      allHtml += `<div style="margin-bottom:1rem"><div style="font-size:0.8rem;font-weight:600;color:var(--text-2);margin-bottom:0.4rem">${esc(combo.artist)} — ${esc(combo.album)}</div><div class="error-message">${esc(err.message)}</div></div>`;
    }
  }

  statusDiv.style.display = 'none';
  document.getElementById('autoFetchBtn').disabled = false;

  if (!allHtml.trim()) {
    resultsDiv.innerHTML = '<div style="color:var(--text-3);font-size:0.82rem;padding:1rem;text-align:center">No art found for any of the selected files. Try the Search tab instead.</div>';
  } else {
    resultsDiv.innerHTML = allHtml;
  }
}

function selectAutoResult(cardId) {
  document.querySelectorAll('.art-result-card').forEach(c => c.classList.remove('selected'));
  const card = document.getElementById(cardId);
  card.classList.add('selected');
  selectedArtBase64 = card.dataset.base64;
  show('manualApplySection');
  document.getElementById('manualApplySection').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ==========================================
// MANUAL ART — Upload & Search
// ==========================================
function switchManualMode(mode) {
  document.querySelectorAll('.manual-mode-btn').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.manual-panel').forEach(p => p.classList.remove('active'));
  const btnMap = { autofetch: 'manualAutoBtn', search: 'manualSearchBtn', upload: 'manualUploadBtn' };
  const panelMap = { autofetch: 'manualAutoPanel', search: 'manualSearchPanel', upload: 'manualUploadPanel' };
  document.getElementById(btnMap[mode]).classList.add('active');
  document.getElementById(panelMap[mode]).classList.add('active');
}

function handleFileUpload(event) {
  const file = event.target.files[0];
  if (file) readImageFile(file);
}

function readImageFile(file) {
  const reader = new FileReader();
  reader.onload = (e) => {
    selectedArtBase64 = e.target.result.split(',')[1];
    document.getElementById('uploadPreviewImg').src = e.target.result;
    document.getElementById('uploadPreviewInfo').textContent = `${file.name} — ${formatBytesPlain(file.size)}`;
    document.getElementById('uploadPreview').classList.add('visible');
    show('manualApplySection');
  };
  reader.readAsDataURL(file);
}

async function searchArt() {
  const artist = document.getElementById('searchArtist').value.trim();
  const album = document.getElementById('searchAlbum').value.trim();
  if (!artist && !album) return;

  document.getElementById('searchStatus').style.display = 'flex';
  document.getElementById('artResultsGrid').innerHTML = '';

  try {
    const data = await api('POST', '/search-art', { artist, album });
    hide('searchStatus');
    if (data.error) throw new Error(data.error);
    if (!data.results.length) {
      document.getElementById('artResultsGrid').innerHTML = '<div style="color:var(--text-3);font-size:0.82rem;padding:1rem;text-align:center">No results found.</div>';
      return;
    }
    let h = '';
    data.results.forEach((r, i) => {
      h += `<div class="art-result-card" onclick="selectSearchResult(${i})" id="artResult${i}" data-base64="${r.base64}">
        <img class="art-result-img" src="data:${r.mime};base64,${r.base64}" alt="${esc(r.source)}">
        <div class="art-result-source">${esc(r.source)} · ${r.width}×${r.height} · ${formatBytesPlain(r.size)}</div></div>`;
    });
    document.getElementById('artResultsGrid').innerHTML = h;
  } catch (err) {
    hide('searchStatus');
    document.getElementById('artResultsGrid').innerHTML = `<div class="error-message">${esc(err.message)}</div>`;
  }
}

function selectSearchResult(index) {
  document.querySelectorAll('.art-result-card').forEach(c => c.classList.remove('selected'));
  const card = document.getElementById(`artResult${index}`);
  card.classList.add('selected');
  selectedArtBase64 = card.dataset.base64;
  show('manualApplySection');
}

// ==========================================
// MANUAL ART — Apply
// ==========================================
async function applyManualArt() {
  if (!selectedArtBase64) return showError('manualApplySection', 'Select or upload an image first');
  if (!treeSelectedFiles.length) return showError('manualApplySection', 'Select files from the tree first');

  const embedInTracks = document.getElementById('manualEmbedToggle').checked;
  const saveAsFolderArt = document.getElementById('manualFolderArtToggle').checked;
  const overwrite = document.getElementById('manualOverwriteToggle').checked;

  document.getElementById('applyArtBtn').disabled = true;
  document.getElementById('manualApplyStatus').style.display = 'flex';
  document.getElementById('manualResult').innerHTML = '';

  // Group files by parent folder for the apply-art endpoint
  const filesByFolder = {};
  for (const f of treeSelectedFiles) {
    const dir = f.path.substring(0, f.path.lastIndexOf('\\')) || f.path.substring(0, f.path.lastIndexOf('/'));
    if (!filesByFolder[dir]) filesByFolder[dir] = [];
    filesByFolder[dir].push(f.name);
  }

  try {
    let totalEmbedded = 0, totalReplaced = 0, totalSkipped = 0, totalErrors = 0;
    let allFiles = [];

    for (const [folder, files] of Object.entries(filesByFolder)) {
      const data = await api('POST', '/apply-art', {
        path: folder,
        imageBase64: selectedArtBase64,
        embedInTracks,
        saveAsFolderArt,
        overwrite,
        selectedFiles: files,
      });
      if (data.error) throw new Error(data.error);
      totalEmbedded += data.report.embedded;
      totalReplaced += data.report.replaced;
      totalSkipped += data.report.skipped;
      totalErrors += data.report.errors.length;
      allFiles = allFiles.concat(data.report.files);
    }

    hide('manualApplyStatus');
    document.getElementById('applyArtBtn').disabled = false;

    let h = `<div class="success-message" style="margin-top:1rem">✓ Done — ${totalEmbedded} embedded, ${totalReplaced} replaced, ${totalSkipped} skipped</div>`;
    if (allFiles.length) {
      h += '<div style="margin-top:1rem"><table class="report-file-table"><thead><tr><th>File</th><th>Action</th><th>Before</th><th>After</th><th>Δ</th></tr></thead><tbody>';
      for (const f of allFiles) {
        const d = f.sizeAfter - f.sizeBefore;
        h += `<tr><td>${esc(truncate(f.name,38))}</td><td><span class="action-badge ${f.action}">${f.action}</span></td><td class="size-cell">${formatBytesPlain(f.sizeBefore)}</td><td class="size-cell">${formatBytesPlain(f.sizeAfter)}</td><td class="size-delta ${d>0?'positive':d<0?'negative':'zero'}">${formatBytes(d)}</td></tr>`;
      }
      h += '</tbody></table></div>';
    }
    document.getElementById('manualResult').innerHTML = h;
  } catch (err) {
    hide('manualApplyStatus');
    document.getElementById('applyArtBtn').disabled = false;
    showError('manualApplySection', `Apply failed: ${err.message}`);
  }
}

// ==========================================
// Shared
// ==========================================
function showError(sectionId, message) {
  const section = document.getElementById(sectionId);
  const existing = section.querySelector('.error-message');
  if (existing) existing.remove();
  const div = document.createElement('div');
  div.className = 'error-message';
  div.innerHTML = `<span>⚠ ${esc(message)}</span>`;
  const body = section.querySelector('.card-body') || section;
  body.appendChild(div);
  setTimeout(() => { if (div.parentNode) div.remove(); }, 8000);
}

// ==========================================
// Session Persistence
// ==========================================
const SESSION_KEY = 'coverart_session';

function saveSession() {
  const session = {
    activeTab: document.querySelector('.tab-btn.active')?.textContent?.trim().toLowerCase().replace(' ', '') || 'autoscan',
    folderPaths: document.getElementById('folderPaths')?.value || '',
    treePath: document.getElementById('treePath')?.value || '',
    removeFolder: document.getElementById('removeFolder')?.value || '',
    overwrite: document.getElementById('overwriteToggle')?.checked || false,
    embedInFiles: document.getElementById('embedToggle')?.checked ?? true,
    saveFolderArt: document.getElementById('folderArtToggle')?.checked ?? true,
    removeEmbedded: document.getElementById('removeEmbeddedToggle')?.checked ?? true,
    removeExternal: document.getElementById('removeExternalToggle')?.checked ?? true,
    manualEmbed: document.getElementById('manualEmbedToggle')?.checked ?? true,
    manualFolderArt: document.getElementById('manualFolderArtToggle')?.checked || false,
    manualOverwrite: document.getElementById('manualOverwriteToggle')?.checked || false,
    lastOperationId: currentOperationId || null,
  };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

function loadSession() {
  try {
    const data = localStorage.getItem(SESSION_KEY);
    return data ? JSON.parse(data) : null;
  } catch { return null; }
}

// Auto-save on changes
function attachPersistence() {
  // Save on input change
  const inputs = ['folderPaths', 'treePath', 'removeFolder'];
  inputs.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', () => saveSession());
  });

  // Save on toggle change
  const toggles = ['overwriteToggle', 'embedToggle', 'folderArtToggle', 'removeEmbeddedToggle', 'removeExternalToggle', 'manualEmbedToggle', 'manualFolderArtToggle', 'manualOverwriteToggle'];
  toggles.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', () => saveSession());
  });
}

// ==========================================
// Init
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
  initTheme();

  // Restore session
  const session = loadSession();
  if (session) {
    if (session.folderPaths) document.getElementById('folderPaths').value = session.folderPaths;
    if (session.treePath) document.getElementById('treePath').value = session.treePath;
    if (session.removeFolder) document.getElementById('removeFolder').value = session.removeFolder;

    document.getElementById('overwriteToggle').checked = session.overwrite || false;
    document.getElementById('embedToggle').checked = session.embedInFiles ?? true;
    document.getElementById('folderArtToggle').checked = session.saveFolderArt ?? true;
    document.getElementById('removeEmbeddedToggle').checked = session.removeEmbedded ?? true;
    document.getElementById('removeExternalToggle').checked = session.removeExternal ?? true;
    document.getElementById('manualEmbedToggle').checked = session.manualEmbed ?? true;
    document.getElementById('manualFolderArtToggle').checked = session.manualFolderArt || false;
    document.getElementById('manualOverwriteToggle').checked = session.manualOverwrite || false;

    // Restore last operation report
    if (session.lastOperationId) {
      currentOperationId = session.lastOperationId;
    }

    // Restore tab
    const tabMap = { 'autoscan': 'auto', 'removeart': 'remove', 'manualart': 'manual' };
    const tab = tabMap[session.activeTab] || 'auto';
    switchTab(tab);
  }

  // Attach persistence listeners
  attachPersistence();

  // Drag & drop
  const dz = document.getElementById('dropZone');
  if (dz) {
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault(); dz.classList.remove('dragover');
      const file = e.dataTransfer.files[0];
      if (file?.type.startsWith('image/')) readImageFile(file);
    });
  }

  // Enter key shortcuts
  document.getElementById('folderPaths').addEventListener('keydown', e => { if (e.key === 'Enter' && e.ctrlKey) startScan(); });
  document.getElementById('treePath').addEventListener('keydown', e => { if (e.key === 'Enter') browseTree(); });
});

// ==========================================
// Log Panel
// ==========================================
let logPanelTimer = null;

function toggleLogPanel() {
  const panel = document.getElementById('logPanel');
  const btn = document.getElementById('logToggleBtn');
  const isOpen = panel.classList.toggle('open');
  btn.classList.toggle('active', isOpen);

  if (isOpen) {
    refreshLogPanel();
    logPanelTimer = setInterval(refreshLogPanel, 3000);
    initLogPanelResize();
  } else {
    if (logPanelTimer) { clearInterval(logPanelTimer); logPanelTimer = null; }
  }
}

async function refreshLogPanel() {
  const content = document.getElementById('logPanelContent');
  const wasAtBottom = content.scrollHeight - content.scrollTop - content.clientHeight < 40;
  try {
    const data = await api('GET', '/logs?lines=500');
    if (data.content) {
      const lines = data.content.split('\n');
      const html = lines.map(line => {
        const escaped = esc(line);
        if (!line.trim()) return '';
        if (line.includes('[ERROR]')) return `<span class="log-line-error">${escaped}</span>`;
        if (line.includes('[WARN]')) return `<span class="log-line-warn">${escaped}</span>`;
        if (line.includes('[SUCCESS]')) return `<span class="log-line-success">${escaped}</span>`;
        if (line.startsWith('═') || line.startsWith('─')) return `<span class="log-line-separator">${escaped}</span>`;
        if (line.includes('OPERATION:') || line.includes('Time:')) return `<span class="log-line-separator"><b>${escaped}</b></span>`;
        if (line.includes('| {')) return `<span class="log-line-detail">${escaped}</span>`;
        return `<span class="log-line-info">${escaped}</span>`;
      }).join('\n');
      content.innerHTML = html;
      if (wasAtBottom) content.scrollTop = content.scrollHeight;
    }
  } catch (err) {
    content.textContent = 'Failed to load logs: ' + err.message;
  }
}

// Drag-to-resize
function initLogPanelResize() {
  const panel = document.getElementById('logPanel');
  const handle = document.getElementById('logPanelResize');
  if (!handle || handle._bound) return;
  handle._bound = true;

  let startX, startW;
  handle.addEventListener('mousedown', (e) => {
    e.preventDefault();
    startX = e.clientX;
    startW = panel.offsetWidth;
    panel.classList.add('resizing');
    document.addEventListener('mousemove', onDrag);
    document.addEventListener('mouseup', onStop);
  });

  function onDrag(e) {
    const delta = startX - e.clientX;
    const newW = Math.max(320, Math.min(window.innerWidth * 0.85, startW + delta));
    panel.style.width = newW + 'px';
  }
  function onStop() {
    panel.classList.remove('resizing');
    document.removeEventListener('mousemove', onDrag);
    document.removeEventListener('mouseup', onStop);
  }
}

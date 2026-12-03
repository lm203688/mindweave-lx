// MindWeave main application logic. Wires F1–F5 to the UI, enforces Pro gating, and manages the local library.
import * as db from './db.js';
import { hasKey, getSettings } from './ai.js';
import { classifyText } from './classify.js';
import { organizeBatch } from './batch.js';
import { keywordSearch, semanticSearch } from './search.js';
import { computeHealth } from './health.js';
import { structureArticle } from './paste.js';
import { verifyLicense, openCheckout, isPro } from './license.js';

const $ = (id) => document.getElementById(id);
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function setStatus(el, msg, type) {
  el.textContent = msg || '';
  el.className = 'status' + (type ? ' ' + type : '');
}

// ---------- Pro gating ----------
function refreshProUI() {
  const pro = isPro();
  $('proBadge').textContent = pro ? 'Pro' : 'Free';
  $('proBadge').className = 'pro-badge ' + (pro ? 'pro' : 'free');
  ['structureProChip', 'batchProChip'].forEach((id) => {
    const el = $(id);
    if (el) { el.textContent = pro ? 'Active' : 'Pro'; el.className = 'pro-chip' + (pro ? ' on' : ''); }
  });
  // N3 fix: the Search panel shows a Pro chip only once Pro is active; free users
  // see a plain "Keyword search is free" hint so the free feature is not mistaken for a paywall.
  const searchChip = $('searchProChip');
  const searchHint = $('searchFreeHint');
  if (searchChip) { searchChip.hidden = !pro; searchChip.textContent = 'Active'; searchChip.className = 'pro-chip' + (pro ? ' on' : ''); }
  if (searchHint) searchHint.hidden = pro;
  $('structureSave').disabled = true;
}
function requirePro() {
  if (isPro()) return true;
  showProModal();
  return false;
}

function showProModal() { const m = $('proModal'); if (m) m.hidden = false; }
function hideProModal() { const m = $('proModal'); if (m) m.hidden = true; }

// ---------- Soft delete / undo (B3 fix) ----------
// Deleted notes are buffered in localStorage so a mis-click can be undone. Buffer rules:
// at most UNDO_BUFFER_MAX entries, entries expire after UNDO_WINDOW_MS, and deleting
// another note while one is pending clears the buffer (one toast, one undo).
const DELETED_BUFFER_KEY = 'mw_deleted_buffer';
const UNDO_WINDOW_MS = 2 * 60 * 1000;
const UNDO_BUFFER_MAX = 20;

function readDeletedBuffer() {
  try {
    const raw = localStorage.getItem(DELETED_BUFFER_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const now = Date.now();
    return arr.filter((e) => e && e.deletedAt && now - e.deletedAt < UNDO_WINDOW_MS);
  } catch (e) { return []; }
}
function writeDeletedBuffer(entries) {
  try { localStorage.setItem(DELETED_BUFFER_KEY, JSON.stringify(entries.slice(-UNDO_BUFFER_MAX))); }
  catch (e) { /* storage unavailable — undo silently disabled */ }
}

function hideToast() {
  if (window.__undoTimer) { clearTimeout(window.__undoTimer); window.__undoTimer = null; }
  const t = document.querySelector('.toast');
  if (t) t.remove();
}
function showToast(msg) {
  hideToast();
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', 'status');
  const label = document.createElement('span');
  label.className = 'toast-msg';
  label.textContent = msg;
  const btn = document.createElement('button');
  btn.className = 'toast-undo';
  btn.type = 'button';
  btn.textContent = 'Undo';
  btn.addEventListener('click', undoDelete);
  toast.appendChild(label);
  toast.appendChild(btn);
  document.body.appendChild(toast);
  window.__undoTimer = setTimeout(hideToast, UNDO_WINDOW_MS);
}
async function undoDelete() {
  const entries = readDeletedBuffer();
  const last = entries.length ? entries[entries.length - 1] : null;
  if (!last) { hideToast(); return; }
  const { deletedAt, ...note } = last;
  await db.putNote(note);
  writeDeletedBuffer(entries.slice(0, entries.length - 1));
  hideToast();
  await renderNotes();
}

// ---------- Notes rendering ----------
async function renderNotes() {
  const notes = await db.getAllNotes();
  const list = $('notesList');
  if (notes.length === 0) {
    list.innerHTML = '<div class="empty">No notes yet. Add one with the Structure tab or "+ New Note".</div>';
    return;
  }
  list.innerHTML = notes.slice().reverse().map((n) => `
    <div class="note-card" data-id="${n.id}">
      <div class="note-title">${esc(n.title || '(untitled)')}</div>
      ${n.summary ? `<div class="note-summary">${esc(n.summary)}</div>` : ''}
      <div class="note-meta">
        ${n.category ? `<span class="chip cat">${esc(n.category)}</span>` : ''}
        ${(n.tags || []).map((t) => `<span class="chip tag">${esc(t)}</span>`).join('')}
        ${n.date ? `<span class="chip">${esc(n.date)}</span>` : ''}
      </div>
    </div>`).join('');
  list.querySelectorAll('.note-card').forEach((card) => {
    card.addEventListener('click', () => openNote(Number(card.dataset.id)));
  });
}

async function openNote(id) {
  const n = await db.getNote(id);
  if (!n) return;
  const text = n.content || n.summary || '';
  // B3 fix: the warning is explicit about permanence, and the deletion is
  // recoverable through the Undo toast instead of being irreversible.
  const ok = confirm('This action cannot be undone.\n\nNote: ' + (n.title || '(untitled)') + '\n\n' + text.slice(0, 2000) + '\n\nDelete this note?');
  if (!ok) return;
  const saved = {
    id: n.id,
    title: n.title,
    content: n.content,
    category: n.category,
    tags: n.tags || [],
    summary: n.summary,
    source: n.source,
    date: n.date,
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
    deletedAt: Date.now()
  };
  await db.deleteNote(id);
  await renderNotes();
  writeDeletedBuffer([saved]);
  showToast('Note deleted.');
}

// ---------- Structure (F1 + F5) ----------
let pendingStructure = null;

async function onStructure() {
  if (!requirePro()) return;
  const text = $('structureInput').value.trim();
  if (!text) { setStatus($('structureStatus'), 'Paste some text first.', 'warn'); return; }
  if (!hasKey()) { setStatus($('structureStatus'), 'Add your AI key in Settings first.', 'warn'); return; }
  setStatus($('structureStatus'), 'Structuring… this may take a moment.', '');
  $('structureBtn').disabled = true;
  try {
    const result = text.length > 1500 ? await structureArticle(text) : await classifyText(text);
    pendingStructure = Object.assign({ content: text }, result);
    $('structurePreview').hidden = false;
    const outline = (result.outline || []).length ? '<h3>Outline</h3><ul>' + result.outline.map((o) => '<li>' + esc(o) + '</li>').join('') + '</ul>' : '';
    $('structurePreview').innerHTML = `
      <h3>${esc(result.title || '(untitled)')}</h3>
      <dl class="kv">
        <dt>Category</dt><dd>${esc(result.category || 'Other')}</dd>
        <dt>Tags</dt><dd>${(result.tags || []).map(esc).join(', ') || '—'}</dd>
        <dt>Summary</dt><dd>${esc(result.summary || '—')}</dd>
        <dt>Source</dt><dd>${esc(result.source || 'note')}</dd>
        <dt>Date</dt><dd>${esc(result.date || '—')}</dd>
      </dl>${outline}
      <p class="muted">Preview above. Save to add it to your library.</p>`;
    $('structureSave').disabled = false;
    setStatus($('structureStatus'), 'Ready. Review the preview, then Save.', 'ok');
  } catch (e) {
    setStatus($('structureStatus'), 'Error: ' + (e.message || e), 'err');
  } finally {
    $('structureBtn').disabled = false;
  }
}

async function onStructureSave() {
  if (!pendingStructure) return;
  await db.addNote(pendingStructure);
  pendingStructure = null;
  $('structureInput').value = '';
  $('structurePreview').hidden = true;
  $('structureSave').disabled = true;
  setStatus($('structureStatus'), 'Saved to library.', 'ok');
  await renderNotes();
}

// ---------- Batch (F2) ----------
let pendingBatch = null;

async function onBatch() {
  if (!requirePro()) return;
  const text = $('batchInput').value.trim();
  if (!text) { setStatus($('batchStatus'), 'Paste notes (one per line, or separated by blank lines).', 'warn'); return; }
  if (!hasKey()) { setStatus($('batchStatus'), 'Add your AI key in Settings first.', 'warn'); return; }
  const notes = text.split(/\n\s*\n/).map((s) => s.trim()).filter((s) => s.length > 1);
  if (notes.length === 0) { setStatus($('batchStatus'), 'No notes detected.', 'warn'); return; }
  if (notes.length > 50) { setStatus($('batchStatus'), 'Batch limited to 50 notes at a time.', 'warn'); return; }

  $('batchBtn').disabled = true;
  $('batchProgress').hidden = false;
  setStatus($('batchStatus'), 'Organizing ' + notes.length + ' notes…', '');
  try {
    const { items, duplicates } = await organizeBatch(notes, (done, total) => {
      $('batchProgress').querySelector('.bar').style.width = Math.round((done / total) * 100) + '%';
      $('batchProgress').querySelector('.progress-text').textContent = done + ' / ' + total;
    });
    pendingBatch = items.filter((i) => i.title !== '(failed)');
    $('batchResults').hidden = false;
    const dupHtml = duplicates.length ? '<h3>Possible duplicates (' + duplicates.length + ')</h3><ul>' + duplicates.slice(0, 10).map((d) => '<li>#' + d.title + '</li>').join('') + '</ul>' : '';
    $('batchResults').innerHTML = `
      <h3>Organized ${pendingBatch.length} / ${items.length}</h3>
      ${items.map((i, idx) => `<div class="kv"><dt>${idx + 1}</dt><dd><strong>${esc(i.title)}</strong> [${esc(i.category)}] ${esc(i.summary)}</dd></div>`).slice(0, 20).join('')}
      ${items.length > 20 ? '<p class="muted">…' + (items.length - 20) + ' more below (saved).</p>' : ''}
      ${dupHtml}`;
    $('batchSave').disabled = pendingBatch.length === 0;
    setStatus($('batchStatus'), 'Done. Review, then Save All.', 'ok');
  } catch (e) {
    setStatus($('batchStatus'), 'Error: ' + (e.message || e), 'err');
  } finally {
    $('batchBtn').disabled = false;
    $('batchProgress').hidden = true;
  }
}

async function onBatchSave() {
  if (!pendingBatch || pendingBatch.length === 0) return;
  await db.bulkAdd(pendingBatch.map((n) => ({ title: n.title, content: n.content, category: n.category, tags: n.tags, summary: n.summary, source: n.source, date: n.date })));
  pendingBatch = null;
  $('batchInput').value = '';
  $('batchResults').hidden = true;
  $('batchSave').disabled = true;
  setStatus($('batchStatus'), 'Saved all to library.', 'ok');
  await renderNotes();
}

// ---------- Search (F3) ----------
async function onSearch() {
  const q = $('searchInput').value.trim();
  if (!q) { setStatus($('searchStatus'), 'Enter a search query.', 'warn'); return; }
  const notes = await db.getAllNotes();
  let results;
  if (isPro() && hasKey()) {
    setStatus($('searchStatus'), 'Semantic search (Pro)…', '');
    try { results = await semanticSearch(notes, q); }
    catch (e) { setStatus($('searchStatus'), 'Semantic failed (' + (e.message || e) + '), showing keyword results.', 'warn'); results = keywordSearch(notes, q); }
  } else {
    results = keywordSearch(notes, q);
  }
  $('searchResults').hidden = false;
  if (results.length === 0) {
    $('searchResults').innerHTML = '<p class="muted">No matching notes.</p>';
  } else {
    $('searchResults').innerHTML = results.map((r) => `
      <div class="note-card" style="cursor:default">
        <div class="note-title">${esc(r.note.title || '(untitled)')}</div>
        ${r.note.summary ? `<div class="note-summary">${esc(r.note.summary)}</div>` : ''}
        <div class="note-meta">${r.note.category ? `<span class="chip cat">${esc(r.note.category)}</span>` : ''}${r.reason ? `<span class="chip">${esc(r.reason)}</span>` : ''}</div>
      </div>`).join('');
  }
  setStatus($('searchStatus'), results.length + ' result(s).', 'ok');
}

// ---------- Dashboard (F4) ----------
async function renderHealth() {
  const notes = await db.getAllNotes();
  const h = computeHealth(notes);
  const el = $('healthScore');
  // N2 fix: an empty library has no score, so show "N/A" plus guidance.
  if (h.score === null) {
    el.innerHTML = `
      <div class="health-score">N/A</div>
      <div class="health-sub">Your library is empty. Start adding notes to see your health score.</div>`;
    $('healthIssues').innerHTML = '<p class="muted">Add notes in the Structure tab, then refresh this dashboard to see your organization score and the issues to fix.</p>';
    return;
  }
  el.innerHTML = `
    <div class="health-score ${h.grade}">${h.score}</div>
    <div class="health-sub">Organization score · ${h.total} note(s)${h.grade === 'good' ? ' · Healthy' : h.grade === 'mid' ? ' · Needs work' : ' · In poor shape'}</div>`;
  const issues = $('healthIssues');
  if (h.issues.length === 0) {
    issues.innerHTML = '<p class="muted">No issues found. Your knowledge base is well organized.</p>';
  } else {
    issues.innerHTML = '<h3>Issues to fix</h3><ul class="issue-list">' + h.issues.map((i) =>
      `<li><span>${esc(i.label)}</span><span class="chip">${i.count}</span></li>`).join('') + '</ul>';
  }
}

// ---------- Settings ----------
function loadSettings() {
  const s = getSettings();
  $('aiProvider').value = s.provider || 'openai';
  $('aiApiKey').value = s.apiKey || '';
  $('aiBaseUrl').value = s.baseUrl || '';
}
function saveSettings() {
  localStorage.setItem('nc_provider', $('aiProvider').value);
  localStorage.setItem('nc_api_key', $('aiApiKey').value.trim());
  localStorage.setItem('nc_base_url', $('aiBaseUrl').value.trim());
}

// N1 fix: activation uses the in-app modal instead of prompt()/alert(), with a
// visible "Verifying..." state while the license worker is contacted.
function showActivateModal() {
  const key = $('activateKey'), st = $('activateStatus'), m = $('activateModal');
  if (key) key.value = '';
  if (st) setStatus(st, '', '');
  if (m) m.hidden = false;
  if (key) key.focus();
}
function hideActivateModal() { const m = $('activateModal'); if (m) m.hidden = true; }

async function onActivateSubmit() {
  const key = $('activateKey'), btn = $('activateSubmit'), st = $('activateStatus');
  if (!key || !st) return;
  const k = key.value.trim();
  if (!k) { setStatus(st, 'Enter a license key.', 'warn'); return; }
  if (btn) btn.disabled = true;
  setStatus(st, 'Verifying...', '');
  try {
    const res = await verifyLicense(k);
    if (res.valid) {
      setStatus(st, 'Pro activated.', 'ok');
      refreshProUI();
      setTimeout(() => hideActivateModal(), 900);
    } else {
      setStatus(st, 'Activation failed: ' + res.error, 'err');
    }
  } catch (e) {
    setStatus(st, 'Activation failed: ' + (e.message || e), 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ---------- Init ----------
function bind() {
  document.querySelectorAll('.tab').forEach((t) => {
    t.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
      document.querySelectorAll('.panel').forEach((x) => x.classList.remove('active'));
      t.classList.add('active');
      $('tab-' + t.dataset.tab).classList.add('active');
      if (t.dataset.tab === 'notes') renderNotes();
      if (t.dataset.tab === 'dashboard') renderHealth();
      if (t.dataset.tab === 'settings') loadSettings();
    });
  });
  // N4 fix: the plain "+ New Note" flow points users to the Structure tab for AI classification.
  $('newNoteBtn').addEventListener('click', async () => {
    const title = prompt('Tip: use the Structure tab for AI classification.\n\nTitle:');
    if (title === null) return;
    const content = prompt('Content:');
    if (title && content) { await db.addNote({ title, content, category: 'Other' }); await renderNotes(); }
  });
  $('structureBtn').addEventListener('click', onStructure);
  $('structureSave').addEventListener('click', onStructureSave);
  $('batchBtn').addEventListener('click', onBatch);
  $('batchSave').addEventListener('click', onBatchSave);
  $('searchBtn').addEventListener('click', onSearch);
  $('searchInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') onSearch(); });
  $('healthRefresh').addEventListener('click', renderHealth);
  $('aiProvider').addEventListener('change', saveSettings);
  $('aiApiKey').addEventListener('change', saveSettings);
  $('aiBaseUrl').addEventListener('change', saveSettings);
  // Store edition has no Paddle / license UI: bind Pro elements only if present.
  const on = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
  on('activateBtn', showActivateModal);
  on('buyBtn', () => openCheckout());
  on('proBtn', showProModal);
  on('modalClose', hideProModal);
  on('modalBuy', () => { hideProModal(); openCheckout(); });
  on('modalActivate', () => { hideProModal(); showActivateModal(); });
  on('activateSubmit', onActivateSubmit);
  on('activateClose', hideActivateModal);
  const ak = $('activateKey');
  if (ak) ak.addEventListener('keydown', (e) => { if (e.key === 'Enter') onActivateSubmit(); });
}

async function init() {
  await db.getAllNotes().catch(() => null);
  bind();
  refreshProUI();
  await renderNotes();
}
init();

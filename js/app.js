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
  ['structureProChip', 'batchProChip', 'searchProChip'].forEach((id) => {
    const el = $(id);
    if (el) { el.textContent = pro ? 'Active' : 'Pro'; el.className = 'pro-chip' + (pro ? ' on' : ''); }
  });
  $('structureSave').disabled = true;
}
function requirePro() {
  if (isPro()) return true;
  showProModal();
  return false;
}

function showProModal() { $('proModal').hidden = false; }
function hideProModal() { $('proModal').hidden = true; }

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
  const ok = confirm('Note: ' + (n.title || '(untitled)') + '\n\n' + text.slice(0, 2000) + '\n\nDelete this note?');
  if (ok) { await db.deleteNote(id); await renderNotes(); }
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

async function onActivate() {
  const key = prompt('Enter your MindWeave Pro license key:');
  if (!key) return;
  const res = await verifyLicense(key);
  alert(res.valid ? 'Pro activated.' : 'Activation failed: ' + res.error);
  refreshProUI();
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
  $('newNoteBtn').addEventListener('click', async () => {
    const title = prompt('Title:');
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
  $('activateBtn').addEventListener('click', onActivate);
  $('buyBtn').addEventListener('click', () => openCheckout());
  $('proBtn').addEventListener('click', showProModal);
  $('modalClose').addEventListener('click', hideProModal);
  $('modalBuy').addEventListener('click', () => { hideProModal(); openCheckout(); });
  $('modalActivate').addEventListener('click', async () => { hideProModal(); await onActivate(); });
}

async function init() {
  await db.getAllNotes().catch(() => null);
  bind();
  refreshProUI();
  await renderNotes();
}
init();

// F2: Batch organize. Classifies many notes with a bounded pool + retry/backoff, then flags duplicates and near-duplicates.
import { classifyText } from './classify.js';

const POOL = 2;
const MAX_RETRY = 2;

function delay(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function withRetry(fn, label) {
  let lastErr;
  for (let i = 0; i <= MAX_RETRY; i++) {
    try { return await fn(); }
    catch (e) { lastErr = e; await delay(1000 * Math.pow(2, i)); }
  }
  throw new Error('Failed after retries: ' + label + ' — ' + lastErr.message);
}

function norm(s) { return String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); }

// Heuristic duplicate detection: normalized title equality, containment, or >80% token overlap.
function isDup(a, b) {
  const ta = norm(a.title), tb = norm(b.title);
  if (!ta || !tb) return false;
  if (ta === tb) return true;
  if (ta.includes(tb) || tb.includes(ta)) return true;
  const sa = new Set(ta.split(' ')), sb = new Set(tb.split(' '));
  if (sa.size === 0 || sb.size === 0) return false;
  let inter = 0;
  sa.forEach((w) => { if (sb.has(w)) inter++; });
  return inter / Math.min(sa.size, sb.size) > 0.8;
}

export async function organizeBatch(texts, onProgress) {
  const items = new Array(texts.length);
  let next = 0;
  let done = 0;

  async function worker() {
    while (next < texts.length) {
      const i = next++;
      const raw = texts[i];
      try {
        const rec = await withRetry(() => classifyText(raw), 'note ' + (i + 1));
        items[i] = Object.assign({ raw: raw.slice(0, 200), content: raw }, rec);
      } catch (e) {
        items[i] = { raw: raw.slice(0, 200), content: raw, title: '(failed)', category: 'Other', tags: [], summary: 'Classification failed: ' + e.message, source: 'error', date: '' };
      }
      done++;
      if (onProgress) onProgress(done, texts.length);
    }
  }

  const workers = [];
  for (let w = 0; w < POOL; w++) workers.push(worker());
  await Promise.all(workers);

  // Duplicate detection pass.
  const duplicates = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (items[i] && items[j] && isDup(items[i], items[j])) {
        duplicates.push({ a: i, b: j, title: items[j].title });
      }
    }
  }
  return { items, duplicates };
}

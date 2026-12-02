// F3: Search. Keyword search (free) + semantic rerank with the user's LLM key (Pro).
import { chat } from './ai.js';

function haystack(note) {
  return [note.title, note.content, note.summary, note.category, (note.tags || []).join(' ')].join(' ').toLowerCase();
}

// Free keyword search: all query words must appear (case-insensitive).
export function keywordSearch(notes, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return notes.filter((n) => {
    const h = haystack(n);
    return words.every((w) => h.includes(w));
  }).map((n) => ({ note: n, score: 1, reason: 'keyword' }));
}

// Semantic search (Pro): keyword candidate prefilter + LLM relevance rerank.
const RANK_SYSTEM = `You are MindWeave's semantic search reranker. Given a query and a numbered list of note candidates, return ONLY a JSON object:
{ "ranked": [indices from most to least relevant] }
Use semantic relevance, not just literal keywords. Include only candidates that are at least somewhat relevant; an empty array means none are relevant.`;

export async function semanticSearch(notes, query) {
  const candidates = keywordSearch(notes, query).map((r) => r.note);
  // Fall back to a broad candidate set so semantically-related-but-not-keyword notes can still be found.
  const pool = candidates.length >= 3 ? candidates : notes.slice(0, 30);
  if (pool.length === 0) return [];
  if (pool.length === 1) return [{ note: pool[0], score: 1, reason: 'semantic' }];

  const list = pool.map((n, i) => (i + 1) + '. ' + (n.title || '(untitled)') + ' — ' + (n.summary || n.content || '').slice(0, 140)).join('\n');
  const out = await chat({ system: RANK_SYSTEM, user: 'Query: ' + query + '\n\nCandidates:\n' + list, json: true });
  const ranked = Array.isArray(out.ranked) ? out.ranked : [];
  return ranked
    .map((idx) => { const i = Number(idx) - 1; return pool[i] ? { note: pool[i], score: 1 - (Number(idx) / (pool.length + 1)), reason: 'semantic' } : null; })
    .filter(Boolean)
    .slice(0, 10);
}

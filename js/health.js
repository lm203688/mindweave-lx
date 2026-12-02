// F4: Knowledge base health dashboard. Computes an organization score + a prioritized issue list. Local-only, no AI needed.
function norm(s) { return String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); }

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

export function computeHealth(notes) {
  if (!notes || notes.length === 0) {
    // N2 fix: an empty library has no score, so the UI shows "N/A" plus guidance
    // instead of a misleading 100.
    return { score: null, grade: 'empty', total: 0, issues: [] };
  }

  const noCategory = notes.filter((n) => !n.category || n.category === '' || n.category === 'Other' && !(n.tags || []).length);
  const noTags = notes.filter((n) => !(n.tags || []).length);
  const noTitle = notes.filter((n) => !n.title || n.title.trim() === '');

  const dupPairs = [];
  for (let i = 0; i < notes.length; i++) {
    for (let j = i + 1; j < notes.length; j++) {
      if (isDup(notes[i], notes[j])) dupPairs.push([notes[i].id, notes[j].id]);
    }
  }

  let score = 100;
  score -= Math.min(20, noCategory.length * 1);
  score -= Math.min(15, noTags.length * 1);
  score -= Math.min(10, noTitle.length * 2);
  score -= Math.min(10, dupPairs.length * 2);
  score = Math.max(0, score);

  const grade = score >= 80 ? 'good' : score >= 50 ? 'mid' : 'bad';

  const issues = [
    { type: 'uncategorized', label: 'Notes without a real category', count: noCategory.length, noteIds: noCategory.map((n) => n.id) },
    { type: 'untagged', label: 'Notes without tags', count: noTags.length, noteIds: noTags.map((n) => n.id) },
    { type: 'untitled', label: 'Notes without a title', count: noTitle.length, noteIds: noTitle.map((n) => n.id) },
    { type: 'duplicates', label: 'Likely duplicate pairs', count: dupPairs.length, noteIds: dupPairs.flat() }
  ].filter((i) => i.count > 0);

  return { score, grade, total: notes.length, issues };
}

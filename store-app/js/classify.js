// F1: AI auto-classify and structured ingestion. Extracts title/category/tags/summary/source/date from raw text.
import { chat } from './ai.js';

const SYSTEM = `You are MindWeave, an AI note organizer. Given a raw note (meeting notes, research excerpt, article, or any text), extract a clean structured record.
Return ONLY a JSON object with exactly these keys:
{
  "title": "short descriptive title (max 80 chars)",
  "category": "one of: Meeting, Research, Idea, Task, Reference, Article, Personal, Other",
  "tags": ["2-5 lowercase keywords"],
  "summary": "one concise sentence (max 160 chars) capturing the essence",
  "source": "detected source type (meeting, article, book, email, note, unknown)",
  "date": "YYYY-MM-DD if a date is detectable, else empty string"
}
Rules: use English for all fields. Never invent facts not in the text. If something is absent, use empty string or empty array.`;

export function normalize(rec) {
  return {
    title: String(rec.title || '').slice(0, 80),
    category: String(rec.category || 'Other').trim() || 'Other',
    tags: Array.isArray(rec.tags) ? rec.tags.map((t) => String(t).toLowerCase().trim()).filter(Boolean).slice(0, 5) : [],
    summary: String(rec.summary || '').slice(0, 160),
    source: String(rec.source || 'note'),
    date: String(rec.date || '').slice(0, 10)
  };
}

export async function classifyText(text) {
  const out = await chat({ system: SYSTEM, user: 'Raw note:\n\n' + text.slice(0, 12000), json: true });
  return normalize(out);
}

export { SYSTEM as CLASSIFY_SYSTEM };

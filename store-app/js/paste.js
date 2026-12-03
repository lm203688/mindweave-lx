// F5: Paste-to-structure. Turns a pasted full article/text into a structured page draft: outline + summary + keywords + related items, keeping the original text.
import { chat } from './ai.js';
import { classifyText } from './classify.js';

const STRUCT_SYSTEM = `You are MindWeave, an AI note organizer. Given a pasted article or long text, extract a structural outline and supporting metadata.
Return ONLY a JSON object:
{
  "outline": ["section heading 1", "section heading 2", "…(3-8 items, from the text's actual structure)"],
  "keywords": ["3-6 key concepts"],
  "related": ["1-3 related topics or follow-up questions"],
  "summary": "one concise paragraph (max 220 chars)"
}
Rules: use English. Base everything strictly on the provided text; do not invent content.`;

export async function structureArticle(text) {
  const meta = await chat({ system: STRUCT_SYSTEM, user: 'Pasted text:\n\n' + text.slice(0, 14000), json: true });
  const base = await classifyText(text);
  return {
    title: base.title,
    category: base.category,
    tags: base.tags,
    source: base.source,
    date: base.date,
    outline: Array.isArray(meta.outline) ? meta.outline.map(String).slice(0, 8) : [],
    keywords: Array.isArray(meta.keywords) ? meta.keywords.map(String).slice(0, 6) : [],
    related: Array.isArray(meta.related) ? meta.related.map(String).slice(0, 3) : [],
    summary: String(meta.summary || '').slice(0, 220),
    content: text
  };
}

// MindWeave AI layer: direct calls to the user's own LLM endpoint (OpenAI / Claude / Gemini compatible).
// Content goes ONLY to the provider the user configures with their own key. Nothing is transmitted to us.
const DEFAULTS = {
  openai: { url: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4o-mini' },
  claude: { url: 'https://api.anthropic.com/v1/messages', model: 'claude-3-5-haiku-latest' },
  gemini: { url: 'https://generativelanguage.googleapis.com/v1beta/models', model: 'gemini-2.0-flash' }
};

function getSettings() {
  return {
    provider: localStorage.getItem('mw_provider') || 'openai',
    apiKey: localStorage.getItem('mw_api_key') || '',
    baseUrl: localStorage.getItem('mw_base_url') || ''
  };
}

function endpointFor(settings) {
  const d = DEFAULTS[settings.provider] || DEFAULTS.openai;
  const base = (settings.baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) return { url: d.url, model: d.model, provider: settings.provider || 'openai' };
  // Allow custom OpenAI-compatible or Claude-compatible base URLs.
  if (settings.provider === 'claude') {
    return { url: base.endsWith('/messages') ? base : base + '/v1/messages', model: d.model, provider: 'claude' };
  }
  if (settings.provider === 'gemini') {
    return { url: base, model: d.model, provider: 'gemini' };
  }
  return { url: base.endsWith('/chat/completions') ? base : base + '/chat/completions', model: d.model, provider: 'openai' };
}

export function hasKey() {
  const s = getSettings();
  return Boolean(s.apiKey);
}

// Unified chat completion. Returns raw text. System + user are sent only to the user's own endpoint.
export async function chat({ system, user, json = true }) {
  const settings = getSettings();
  if (!settings.apiKey) throw new Error('No API key configured. Add your key in Settings.');
  const ep = endpointFor(settings);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90000);

  try {
    if (ep.provider === 'claude') {
      const body = {
        model: ep.model,
        max_tokens: 4096,
        system: system || '',
        messages: [{ role: 'user', content: user }]
      };
      const res = await fetch(ep.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': settings.apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      if (!res.ok) throw new Error('Claude error ' + res.status + ': ' + (await res.text()).slice(0, 300));
      const data = await res.json();
      const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      return json ? extractJson(text) : text;
    }

    if (ep.provider === 'gemini') {
      const url = ep.url + '/' + ep.model + ':generateContent?key=' + encodeURIComponent(settings.apiKey);
      const body = {
        contents: [{ role: 'user', parts: [{ text: (system ? system + '\n\n' : '') + user }] }],
        generationConfig: json ? { responseMimeType: 'application/json' } : {}
      };
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      if (!res.ok) throw new Error('Gemini error ' + res.status + ': ' + (await res.text()).slice(0, 300));
      const data = await res.json();
      const text = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts || [])
        .map((p) => p.text || '').join('\n');
      return json ? extractJson(text) : text;
    }

    // OpenAI-compatible
    const body = { model: ep.model, messages: [] };
    if (system) body.messages.push({ role: 'system', content: system });
    body.messages.push({ role: 'user', content: user });
    body.temperature = 0.3;
    if (json) body.response_format = { type: 'json_object' };
    const res = await fetch(ep.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + settings.apiKey },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    if (!res.ok) throw new Error('OpenAI error ' + res.status + ': ' + (await res.text()).slice(0, 300));
    const data = await res.json();
    const text = data.choices && data.choices[0] && data.choices[0].message ? data.choices[0].message.content : '';
    return json ? extractJson(text) : text;
  } finally {
    clearTimeout(timer);
  }
}

// Best-effort JSON extraction from a model response that may wrap JSON in prose or code fences.
function extractJson(text) {
  if (!text) throw new Error('Empty response from provider.');
  let t = text.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1].trim();
  const first = t.indexOf('{');
  const last = t.lastIndexOf('}');
  if (first >= 0 && last > first) t = t.slice(first, last + 1);
  try { return JSON.parse(t); }
  catch (e) { throw new Error('Could not parse JSON from provider response: ' + e.message); }
}

export { getSettings, extractJson };

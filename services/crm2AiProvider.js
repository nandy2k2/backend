// Sends one conversation to the AI provider, key and model chosen on an agent. A request goes only to that provider: when it
// fails the reason is returned, and no other provider or key is tried.
const { AiKey, PROVIDERS } = require('../Models/crm2aiagentsds');
const vault = require('./crm2PasswordVault');
const text = v => String(v ?? '').trim();
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
// Suggestions only; staff can type any model name or load the list their key can use.
const MODELS = { Claude: ['claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-opus-5-6'], OpenAI: ['gpt-5', 'gpt-4.1', 'gpt-4o'], Gemini: ['gemini-3.7-flash', 'gemini-3.5-flash', 'gemini-2.5-pro', 'gemini-2.5-flash'] };
const deps = { fetch: (...a) => fetch(...a) };
const providerOf = v => { if (!PROVIDERS.includes(v)) throw fail('Choose Claude, OpenAI or Gemini'); return v; };
const modelOf = v => { const m = text(v).replace(/^models\//, ''); if (!m) throw fail('Choose the model'); if (!/^[\w.:\-/]{2,120}$/.test(m)) throw fail('Check the model name'); return m; };
async function secretOf({ colid, provider, keyid }) {
  if (!/^[a-f\d]{24}$/i.test(text(keyid))) throw fail('Choose the API key');
  const row = await AiKey.findOne({ _id: keyid, colid }).select('+secret').lean();
  if (!row) throw fail('The chosen API key no longer exists. Choose another one.');
  if (row.provider !== provider) throw fail(`The chosen API key is for ${row.provider}, not ${provider}`);
  const secret = vault.open(row.secret); if (!secret) throw fail('The saved API key can no longer be opened. Enter it again in AI keys.');
  return secret;
}
const headers = (provider, secret) => ({ 'Content-Type': 'application/json', ...(provider === 'Claude' ? { 'x-api-key': secret, 'anthropic-version': '2026-10-21' } : provider === 'OpenAI' ? { Authorization: `Bearer ${secret}` } : { 'x-goog-api-key': secret }) });
async function call(provider, secret, url, body, ms = 60000) {
  let r; try { r = await deps.fetch(url, { method: body ? 'POST' : 'GET', headers: headers(provider, secret), ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(ms) }); }
  catch (e) { throw fail(`${provider} could not be reached${e.name === 'TimeoutError' ? ': it took too long to answer' : ''}`, 502); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const why = text(data.error?.message || data.error || 'check the key and the model').split(secret).join('***').replace(/\b(sk-|AIza)[\w*.-]{6,}/g, '***').slice(0, 250);
    throw fail(`${provider} refused the request (${r.status}): ${why}`, 502);
  }
  return data;
}
// messages: [{ role: 'user' | 'assistant', text, files? }], first and last from the user. files: [{ name, mime, data }] with base64 PDF, JPG or PNG.
const content = (provider, m) => {
  if (!m.files?.length) return provider === 'Gemini' ? [{ text: m.text }] : m.text;
  const pdf = f => f.mime === 'application/pdf', label = f => `Attached document: ${f.name}`;
  if (provider === 'Claude') return [...m.files.flatMap(f => [{ type: 'text', text: label(f) }, { type: pdf(f) ? 'document' : 'image', source: { type: 'base64', media_type: f.mime, data: f.data } }]), { type: 'text', text: m.text }];
  if (provider === 'OpenAI') return [...m.files.flatMap((f, i) => [{ type: 'text', text: label(f) }, pdf(f) ? { type: 'file', file: { filename: `document-${i + 1}.pdf`, file_data: `data:${f.mime};base64,${f.data}` } } : { type: 'image_url', image_url: { url: `data:${f.mime};base64,${f.data}` } }]), { type: 'text', text: m.text }];
  return [...m.files.flatMap(f => [{ text: label(f) }, { inline_data: { mime_type: f.mime, data: f.data } }]), { text: m.text }];
};
function request(provider, model, system, messages) {
  if (provider === 'Claude') return ['https://api.anthropic.com/v1/messages', { model, max_tokens: 8000, system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], messages: messages.map(m => ({ role: m.role, content: content(provider, m) })) }];
  if (provider === 'OpenAI') return ['https://api.openai.com/v1/chat/completions', { model, messages: [{ role: 'system', content: system }, ...messages.map(m => ({ role: m.role, content: content(provider, m) }))] }];
  return [`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { system_instruction: { parts: [{ text: system }] }, contents: messages.map(m => ({ role: m.role === 'user' ? 'user' : 'model', parts: content(provider, m) })) }];
}
function answer(provider, data) {
  const out = provider === 'Claude' ? (data.content || []).filter(p => p.type === 'text').map(p => p.text).join('') : provider === 'OpenAI' ? data.choices?.[0]?.message?.content : (data.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
  if (data.stop_reason === 'refusal' || !text(out)) throw fail(`${provider} gave no answer to this`, 502);
  return text(out);
}
async function askWith(secret, { provider, model, system, messages, ms }) { const [url, body] = request(providerOf(provider), modelOf(model), system, messages); return answer(provider, await call(provider, secret, url, body, ms)); }
async function ask({ colid, provider, keyid, model, system, messages }) { return askWith(await secretOf({ colid, provider: providerOf(provider), keyid }), { provider, model, system, messages }); }
async function listModels(provider, secret) {
  const url = { Claude: 'https://api.anthropic.com/v1/models?limit=100', OpenAI: 'https://api.openai.com/v1/models', Gemini: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200' }[providerOf(provider)], data = await call(provider, secret, url, null, 20000);
  if (provider === 'Gemini') return (data.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => m.name.replace(/^models\//, ''));
  const ids = (data.data || []).map(m => m.id); return provider === 'Claude' ? ids : ids.filter(id => /^(gpt|o\d|chatgpt)/i.test(id) && !/audio|realtime|image|tts|transcribe|embedding|search|instruct/i.test(id)).sort().reverse();
}
module.exports = { MODELS, deps, providerOf, modelOf, secretOf, ask, askWith, listModels, request, answer };

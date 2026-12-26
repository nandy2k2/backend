// AI agents of CRM 2 Admin Dashboard 2 (/api/v2/crm2-ai-agents) and the public chatbot (/api/v2/public/crm2-ai-agent).
// Staff login with access to that dashboard; the institution always comes from the login token.
const express = require('express'), mongoose = require('mongoose'), jwt = require('jsonwebtoken'), crypto = require('node:crypto'), multer = require('multer');
const { PROVIDERS, KINDS, AiKey, VoiceAgent, VoiceDocument, VoiceChat, FollowupAgent, FollowupLog, FollowupStop } = require('../Models/crm2aiagentsds');
const User = require('../Models/user'), Program = require('../Models/mprograms'), Form = require('../Models/admissiondynamicform'), Institution = require('../Models/institutions'), Criteria = require('../Models/admissionvalidationcriteria'), { masterModels } = require('../Models/crm2ds');
const ai = require('../services/crm2AiProvider'), voice = require('../services/crm2AiVoice'), followup = require('../services/crm2AiFollowup'), mail = require('../services/crm2LeadFormMail'), vault = require('../services/crm2PasswordVault');
const { deps: post } = require('../services/crm2DocApprovalMail'), { canOpen } = require('../services/crm2PageAccess');
const router = express.Router(), publicRouter = express.Router(), text = v => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
const fail = (message, status = 400) => Object.assign(new Error(message), { status }), oid = v => { if (!/^[a-f\d]{24}$/i.test(text(v))) throw fail('Choose a record'); return text(v); };
const origin = req => { const o = text(req.get('origin')); return /^https?:\/\/[^\s/]+$/i.test(o) ? o : ''; };
const send = (res, e) => res.status(e.code === 11000 ? 409 : e.status || 400).json({ message: e.code === 11000 ? 'This name is already used' : e.message, ...(e.errors && e.status ? { errors: e.errors } : e.code === 11000 ? { errors: { name: 'This name is already used' } } : {}) });
const guard = fn => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    let id; try { id = jwt.verify(text(req.get('authorization')).replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET); } catch { throw fail('Sign in to continue', 401); }
    const email = text(id.user || id.email).toLowerCase(), colid = Number(id.colid); if (!email || !(colid > 0)) throw fail('Sign in to continue', 401);
    const actor = await User.findOne({ colid, email }).select('_id role colid email name').lean();
    if (!text(actor?.role) || /^(Student|Agent|Publisher)$/i.test(actor.role) || !await canOpen(actor, ['/crm2-admin-dashboard-2'])) throw fail('You do not have access to AI agents. Ask an admin to allow CRM 2 Admin Dashboard 2 in Menu access.', 403);
    res.json(await fn(req, { colid, email: actor.email }));
  } catch (e) { send(res, e); }
};
const get = (path, fn) => router.get(path, guard(fn)), put = (path, fn, ...mw) => router.post(path, ...mw, guard(fn));
const keysOf = colid => AiKey.find({ colid }).select('name provider last4 updatedAt').sort({ name: 1 }).lean();
const checkKey = async (a, colid) => { await ai.secretOf({ ...a, colid }); };

get('/summary', async (req, { colid }) => {
  const since = new Date(Date.now() - 30 * 864e5), [voices, agents, keys, chats, sent] = await Promise.all([VoiceAgent.find({ colid }).select('name active').lean(), FollowupAgent.find({ colid }).select('name enabled lasterror kind').lean(), AiKey.countDocuments({ colid }), VoiceChat.countDocuments({ colid, createdAt: { $gte: since } }), FollowupLog.countDocuments({ colid, status: 'Sent', createdAt: { $gte: since } })]);
  return { voices, agents, keys, chats, sent };
});
get('/options', async (req, { colid }) => {
  const [keys, senders, automatic, forms, years, documents] = await Promise.all([keysOf(colid), mail.senders(colid), post.config(colid), Form.find({ colid }).select('formid title isactive').sort({ title: 1 }).lean(), Program.distinct('year', { colid }), masterModels.document.find({ colid, status: 'Active' }).select('name').sort({ order: 1, name: 1 }).lean()]);
  return { providers: PROVIDERS, models: ai.MODELS, keys, senders, automatic: automatic?.username || '', forms: forms.map(f => ({ id: f.formid, title: f.title || f.formid, active: f.isactive !== 'No' })), years: years.filter(Boolean).sort().reverse(), documents: documents.map(d => d.name), checks: followup.CHECKS, placeholders: followup.PLACEHOLDERS, languages: voice.LANGUAGES };
});

/* ---------- API keys ---------- */
put('/keys/save', async (req, { colid, email }) => {
  const b = req.body, id = b.id ? oid(b.id) : '', name = text(b.name), secret = text(b.secret), errors = {}; let provider = text(b.provider);
  const old = id ? await AiKey.findOne({ _id: id, colid }).lean() : null; if (id && !old) throw fail('API key not found', 404); if (old) provider = old.provider;
  if (!name) errors.name = 'Enter a name for this key'; else if (name.length > 60) errors.name = 'Keep the name under 60 characters'; else if (await AiKey.exists({ colid, namekey: name.toLowerCase(), ...(id ? { _id: { $ne: id } } : {}) })) errors.name = 'This name is already used';
  if (!PROVIDERS.includes(provider)) errors.provider = 'Choose the provider'; if (!id && !secret) errors.secret = 'Paste the API key'; else if (secret && !/^[\x21-\x7e]{15,400}$/.test(secret)) errors.secret = 'This does not look like an API key';
  if (Object.keys(errors).length) throw Object.assign(fail('Correct the fields marked in red'), { errors });
  const set = { name, namekey: name.toLowerCase(), updatedby: email, ...(secret ? { secret: vault.seal(secret), last4: secret.slice(-4) } : {}) }, row = id ? await AiKey.findOneAndUpdate({ _id: id, colid }, { $set: set }, { new: true }).lean() : await AiKey.create({ ...set, colid, provider, createdby: email });
  return { _id: String(row._id), message: `${name} saved` };
});
put('/keys/delete', async (req, { colid }) => {
  const id = oid(req.body.id), used = (await Promise.all([...[VoiceAgent, FollowupAgent].map(M => M.find({ colid, keyid: id }).select('name').lean()), Criteria.find({ colid, 'ai.keyid': id }).select('formname').lean().then(r => r.map(c => ({ name: `form ${c.formname}` })))])).flat(); if (used.length) throw fail(`This key is used by: ${used.map(u => u.name).join(', ')}. Choose another key there first.`, 409);
  if (!(await AiKey.deleteOne({ _id: id, colid })).deletedCount) throw fail('API key not found', 404); return { message: 'API key deleted' };
});
put('/keys/models', async (req, { colid }) => { const provider = ai.providerOf(text(req.body.provider)); return { models: await ai.listModels(provider, await ai.secretOf({ colid, provider, keyid: req.body.keyid })) }; });
put('/keys/test', async (req, { colid }) => { const { provider, keyid, model } = req.body; await ai.ask({ colid, provider: text(provider), keyid, model, system: 'You are checking a connection.', messages: [{ role: 'user', text: 'Reply with the single word OK.' }] }); return { message: `${provider} answered with ${text(model)}. The key and model work.` }; });

/* ---------- voice agents ---------- */
const voiceOf = async (id, colid) => { const a = await VoiceAgent.findOne({ _id: oid(id), colid }).lean(); if (!a) throw fail('Voice agent not found', 404); return a; };
get('/voice', async (req, { colid }) => {
  const by = (M, match, extra = {}) => M.aggregate([{ $match: { colid, ...match } }, { $group: { _id: '$agentid', n: { $sum: 1 }, ...extra } }]), map = l => new Map(l.map(x => [x._id, x]));
  const [rows, keys, docs, chats] = await Promise.all([VoiceAgent.find({ colid }).select('-namekey').sort({ createdAt: -1 }).lean(), keysOf(colid), by(VoiceDocument, {}, { titles: { $push: '$title' } }), by(VoiceChat, {}, { last: { $max: '$createdAt' }, people: { $addToSet: '$session' } })]), d = map(docs), c = map(chats), k = new Map(keys.map(x => [String(x._id), x.name]));
  return { rows: rows.map(r => ({ ...r, keyname: k.get(r.keyid) || '', documents: d.get(String(r._id))?.n || 0, titles: (d.get(String(r._id))?.titles || []).slice(0, 5), questions: c.get(String(r._id))?.n || 0, visitors: c.get(String(r._id))?.people.length || 0, lastchat: c.get(String(r._id))?.last || null })) };
});
put('/voice/save', async (req, { colid, email }) => {
  const id = req.body.id ? oid(req.body.id) : '', a = voice.cleanAgent(req.body); await checkKey(a, colid).catch(e => { throw Object.assign(e, { errors: { keyid: e.message } }); });
  if (await VoiceAgent.exists({ colid, namekey: a.namekey, ...(id ? { _id: { $ne: id } } : {}) })) throw Object.assign(fail('This name is already used', 409), { errors: { name: 'Another voice agent has this name' } });
  const row = id ? await VoiceAgent.findOneAndUpdate({ _id: id, colid }, { $set: { ...a, lasterror: '', updatedby: email } }, { new: true }).lean() : (await VoiceAgent.create({ ...a, colid, publicid: crypto.randomBytes(16).toString('hex'), createdby: email })).toObject(); if (!row) throw fail('Voice agent not found', 404);
  return { _id: String(row._id), name: row.name, message: `${row.name} saved` };
});
put('/voice/active', async (req, { colid, email }) => { const a = await voiceOf(req.body.id, colid), active = req.body.active === true; if (active) await checkKey(a, colid); await VoiceAgent.updateOne({ _id: a._id, colid }, { $set: { active, updatedby: email } }); return { message: `${a.name} is ${active ? 'on' : 'off'}` }; });
put('/voice/delete', async (req, { colid }) => { const a = await voiceOf(req.body.id, colid), q = { colid, agentid: String(a._id) }; await Promise.all([VoiceAgent.deleteOne({ _id: a._id, colid }), VoiceDocument.deleteMany(q), VoiceChat.deleteMany(q)]); return { message: `${a.name} deleted` }; });
get('/voice/:id/documents', async (req, { colid }) => { const a = await voiceOf(req.params.id, colid); return { rows: await VoiceDocument.find({ colid, agentid: String(a._id) }).select('title filename kind characters createdAt createdby').sort({ createdAt: 1 }).lean() }; });
get('/voice/:id/chats', async (req, { colid }) => { const a = await voiceOf(req.params.id, colid); return { rows: await VoiceChat.find({ colid, agentid: String(a._id) }).sort({ createdAt: -1 }).limit(500).lean() }; });
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } }).single('file'), file = (req, res, next) => upload(req, res, e => (e ? send(res, fail(e.code === 'LIMIT_FILE_SIZE' ? 'The file must be 15 MB or smaller' : e.message)) : next()));
put('/voice/documents/add', async (req, { colid, email }) => {
  const a = await voiceOf(req.body.id, colid), q = { colid, agentid: String(a._id) }, title = (text(req.body.title) || text(req.file?.originalname).replace(/\.[^.]+$/, '')).slice(0, 150); if (!title) throw fail('Enter a title');
  if (await VoiceDocument.countDocuments(q) >= voice.MAX_DOCS) throw fail(`An agent can have up to ${voice.MAX_DOCS} documents`); if ((await VoiceDocument.find(q).select('title').lean()).some(d => d.title.toLowerCase() === title.toLowerCase())) throw fail(`"${title}" is already added. Delete the old one first.`, 409);
  const read = req.file ? await voice.readFile(req.file) : { text: voice.cleanText(req.body.text), kind: 'text' }; await VoiceDocument.create({ ...q, title, filename: req.file?.originalname || '', kind: read.kind, characters: read.text.length, text: read.text, createdby: email }); return { message: `${title} added` };
}, file);
put('/voice/documents/delete', async (req, { colid }) => { if (!(await VoiceDocument.deleteOne({ _id: oid(req.body.id), colid })).deletedCount) throw fail('Document not found', 404); return { message: 'Document deleted' }; });

/* ---------- follow-up agents ---------- */
const agentOf = async (id, colid) => { const a = await FollowupAgent.findOne({ _id: oid(id), colid }).lean(); if (!a) throw fail('Agent not found', 404); return a; };
const draftOf = (req, colid) => ({ ...followup.cleanAgent(req.body), colid, appurl: origin(req) });
get('/followups', async (req, { colid }) => {
  const [rows, keys, senders, automatic, logs] = await Promise.all([FollowupAgent.find({ colid }).select('-namekey').sort({ createdAt: 1 }).lean(), keysOf(colid), mail.senders(colid), post.config(colid), FollowupLog.aggregate([{ $match: { colid } }, { $group: { _id: { a: '$agentid', s: '$status' }, n: { $sum: 1 }, last: { $max: '$sentat' } } }])]);
  const n = (id, s) => logs.find(l => l._id.a === id && l._id.s === s), k = new Map(keys.map(x => [String(x._id), x.name]));
  return { rows: rows.map(r => ({ ...r, running: !!r.runningat && Date.now() - r.runningat < 20 * 60000, keyname: k.get(r.keyid) || '', sender: r.mailtype ? senders.find(s => s.type === r.mailtype && s.id === r.configid)?.username || '' : automatic?.username || '', link: mail.loginLink(colid, r.appurl), sent: n(String(r._id), 'Sent')?.n || 0, failed: n(String(r._id), 'Failed')?.n || 0, lastsent: n(String(r._id), 'Sent')?.last || null })) };
});
put('/followups/save', async (req, { colid, email }) => {
  const id = req.body.id ? oid(req.body.id) : '', a = followup.cleanAgent(req.body), old = id ? await agentOf(id, colid) : null; if (old && old.kind !== a.kind) throw fail('The type of an agent cannot change'); await checkKey(a, colid).catch(e => { throw Object.assign(e, { errors: { keyid: e.message } }); });
  if (a.mailtype) await mail.senderOf(a, colid).catch(e => { throw Object.assign(e, { errors: { sender: e.message } }); }); const known = new Set((await Form.find({ colid, formid: { $in: a.forms } }).select('formid').lean()).map(f => f.formid)); if (a.forms.some(f => !known.has(f))) throw Object.assign(fail('One of the application forms no longer exists'), { errors: { forms: 'Choose the forms again' } });
  if (await FollowupAgent.exists({ colid, namekey: a.namekey, ...(id ? { _id: { $ne: id } } : {}) })) throw Object.assign(fail('This name is already used', 409), { errors: { name: 'Another agent has this name' } });
  const set = { ...a, updatedby: email, lasterror: '', ...(origin(req) ? { appurl: origin(req) } : {}) }, row = id ? await FollowupAgent.findOneAndUpdate({ _id: id, colid }, { $set: set }, { new: true }).lean() : await FollowupAgent.create({ ...set, colid, createdby: email }); return { _id: String(row._id), message: `${row.name} saved${row.enabled ? '' : '. It is off until you turn it on.'}` };
});
put('/followups/check', async (req, { colid }) => { const a = await agentOf(req.body.id, colid), p = await followup.plan(a); return { ...p, due: p.due.length, today: Math.min(p.due.length, a.dailylimit), rows: p.due.slice(0, 200).map(d => ({ record: d.record, name: d.name, email: d.email, step: d.step + 1, items: d.items, program: d.values.program || '' })) }; });
put('/followups/enable', async (req, { colid, email }) => {
  const a = await agentOf(req.body.id, colid), enabled = req.body.enabled === true; if (enabled) { await followup.ready(a); if (!mail.loginLink(colid, a.appurl)) throw fail('Open this agent and save it once, so that its emails get the right website link'); }
  await FollowupAgent.updateOne({ _id: a._id, colid }, { $set: enabled ? { enabled, enabledby: email, enabledat: new Date(), lasterror: '' } : { enabled } }); return { message: enabled ? `${a.name} is on. It sends every day from ${a.hour % 12 || 12} ${a.hour < 12 ? 'AM' : 'PM'}.` : `${a.name} is off` };
});
put('/followups/run', async (req, { colid }) => { const a = await agentOf(req.body.id, colid); if (a.runningat && Date.now() - a.runningat < 20 * 60000) throw fail('This agent is already running', 409); await followup.ready(a); followup.run(a, { manual: true }).catch(e => console.error('Follow-up agent failed', e.message)); return { message: `${a.name} has started` }; });
put('/followups/delete', async (req, { colid }) => { const a = await agentOf(req.body.id, colid); if (a.enabled) throw fail('Turn the agent off before deleting it', 409); await Promise.all([FollowupAgent.deleteOne({ _id: a._id, colid }), FollowupLog.deleteMany({ colid, agentid: String(a._id) })]); return { message: `${a.name} deleted` }; });
put('/followups/preview', async (req, { colid }) => { const m = await followup.sample(draftOf(req, colid), Math.max(0, Math.min(4, Number(req.body.step) || 0))); return { subject: m.subject, html: m.html, byai: m.byai, note: m.note.replace('Sent as written', 'Shown as written') }; });
// A test goes only to the signed-in staff user, with sample details.
put('/followups/test', async (req, { colid, email }) => { const a = draftOf(req, colid), config = await followup.ready(a), m = await followup.sample(a, Math.max(0, Math.min(4, Number(req.body.step) || 0))); await post.send(config, { to: email, subject: `[Test] ${m.subject}`, html: m.html, text: m.text }); return { message: `Test sent from ${config.username} to ${email}${m.byai ? '' : a.personalise ? '. The AI did not write it: check the key and model.' : ''}` }; });
get('/followups/:id/log', async (req, { colid }) => { const a = await agentOf(req.params.id, colid), [rows, stops] = await Promise.all([FollowupLog.find({ colid, agentid: String(a._id) }).sort({ createdAt: -1 }).limit(500).lean(), FollowupStop.find({ colid }).select('email').lean()]), s = new Set(stops.map(x => x.email)); return { rows: rows.map(r => ({ ...r, stopped: s.has(r.to) })) }; });
put('/followups/stop', async (req, { colid, email }) => { const to = text(req.body.email).toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw fail('Choose a person'); if (req.body.stop === false) { await FollowupStop.deleteOne({ colid, email: to }); return { message: `Reminders to ${to} can go out again` }; } await FollowupStop.updateOne({ colid, email: to }, { $setOnInsert: { createdby: email } }, { upsert: true }); return { message: `No agent will write to ${to} any more` }; });

/* ---------- public chatbot ---------- */
const open = fn => async (req, res) => { res.set('Cache-Control', 'no-store'); try { res.json(await fn(req)); } catch (e) { if (!e.status) console.error('AI agent chat failed', e.message); res.status(e.status || 500).json({ message: e.status ? e.message : 'Something went wrong. Please try again.' }); } };
publicRouter.get('/:id', open(async req => { const a = await voice.findPublic(req.params.id), i = await Institution.findOne({ colid: a.colid }).select('institutionname').lean(); return { name: a.name, description: a.description, greeting: a.greeting, suggestions: a.suggestions, language: a.language, color: a.color, voice: a.voice, institution: text(i?.institutionname) }; }));
publicRouter.post('/:id/chat', open(async req => voice.chat(await voice.findPublic(req.params.id), { message: req.body?.message, session: req.body?.session, spoken: req.body?.spoken, ip: req.ip })));
module.exports = { router, publicRouter };

// CRM 2 Admin Dashboard 2 > Settings (/api/v2/crm2-settings): counselor program mapping, leads from email, application
// forms linked to lead login, and all CRM 2 masters. The institution and the person always come from the login token.
const router = require('express').Router(), S = require('../services/staffGuard'), lists = require('../services/crm2SettingsLists'), agents = require('../services/crm2MailAgent'), link = require('../services/crm2ApplicationLead');
const { MailAgent, MailRun } = require('../Models/crm2mailagentds'), intake = require('./crm2MailIntake'), { masterModels } = require('../Models/crm2ds'), Application = require('../Models/admissionapplicationdynamic'), Program = require('../Models/mprograms');
const { text, key, exact, fail, invalid, oid, idsOf, rowsOf, plural, run, guard, natural } = S, PAGE = '/crm2-admin-dashboard-2';
router.use(guard(() => [PAGE]), (req, res, next) => (/^(agent|publisher)$/i.test(req.actor.role) ? res.status(403).json({ message: 'Settings are for staff only' }) : next()));
const get = (p, fn) => router.get(p, run(fn)), post = (p, fn) => router.post(p, run(fn));
const { Config, Candidate } = intake, OPEN = { deletedat: null };
const BUCKET = { pending: 'Pending', approved: { $in: ['Lead created', 'Duplicate recorded'] }, rejected: 'Rejected' };
async function mailCounts(colid) { const g = await Candidate.aggregate([{ $match: { colid, ...OPEN } }, { $group: { _id: '$status', n: { $sum: 1 } } }]), n = s => g.find(x => x._id === s)?.n || 0; return { pending: n('Pending'), created: n('Lead created'), duplicate: n('Duplicate recorded'), approved: n('Lead created') + n('Duplicate recorded'), rejected: n('Rejected') }; }
const latest = async colid => (await Program.distinct('year', { colid })).filter(Boolean).sort(natural).reverse();

get('/summary', async (req, { colid }) => {
  const kinds = Object.keys(lists.LISTS), years = await latest(colid), [counts, mails, mailagents, mailboxes, linked, waiting, codes, mapped] = await Promise.all([
    Promise.all(kinds.map(async k => { const l = lists.LISTS[k], q = { colid, ...l.scope }; return [k, { total: await l.Model.countDocuments(q), ...(masterModels[k] ? { active: await l.Model.countDocuments({ ...q, status: 'Active' }) } : {}) }]; })),
    mailCounts(colid), MailAgent.find({ colid }).select('name enabled lasterror lastrun nextrun').lean(), Config.countDocuments({ colid, active: true }), Application.countDocuments({ colid, crmleadid: { $ne: null } }), Application.countDocuments({ colid, crmleadid: null }),
    years[0] ? Program.distinct('programcode', { colid, year: years[0] }) : [], lists.LISTS.mapping.Model.distinct('programcode', { colid })]);
  const have = new Set(mapped.map(key));
  return { lists: Object.fromEntries(counts), mapping: { year: years[0] || '', programs: codes.filter(Boolean).length, mapped: codes.filter(c => c && have.has(key(c))).length }, mail: { ...mails, mailboxes, agents: mailagents.length, on: mailagents.filter(a => a.enabled).length, failing: mailagents.filter(a => a.lasterror).map(a => a.name) }, applications: { linked, waiting } };
});
get('/options', async (req, { colid }) => {
  const names = k => masterModels[k].find({ colid, status: 'Active' }).select('name email').sort({ order: 1, name: 1 }).lean(), [programs, forms, addresses, sources, partneragents, partnerpublishers, publisherusers] = await Promise.all([Program.find({ colid }).select('program programcode year').lean(), require('../Models/admissiondynamicform').find({ colid }).select('formid title').sort({ title: 1 }).lean(), lists.LISTS.address.Model.find({ colid }).select('country state city -_id').lean(), names('source'), names('agent'), names('publisher'), require('../Models/user').find({ colid, role: /^publisher$/i }).select('name email -_id').sort({ name: 1 }).limit(500).lean()]);
  return { years: [...new Set(programs.map(p => p.year).filter(Boolean))].sort(natural).reverse(), programs: programs.filter(p => p.programcode && p.program).map(p => ({ year: p.year, program: p.program, programcode: p.programcode })).sort((a, b) => natural(a.program, b.program)), forms: forms.map(f => ({ formid: f.formid, title: f.title || f.formid })), addresses, sources: sources.map(s => s.name), agents: partneragents.map(p => ({ name: p.name, email: p.email })), publishers: partnerpublishers.map(p => ({ name: p.name, email: p.email })), publisherusers };
});
get('/staff', async (req, actor) => ({ rows: (await S.staff(actor, req.query.search)).map(({ name, email, department }) => ({ name, email, department })) }));

/* ---------- mapping and masters ---------- */
get('/lists/:kind', async (req, { colid }) => ({ rows: await lists.rowsOf(req.params.kind, colid) }));
post('/lists/:kind/save', async (req, actor) => { const b = req.body || {}; if (b.id) oid(b.id); try { await lists.save(req.params.kind, b, actor); } catch (e) { if (e.status || e.code === 11000 || e.name === 'MongoServerError') throw e; throw fail(e.message); } return { message: b.id ? 'Changes saved' : `${lists.LABEL[req.params.kind]} added` }; });
post('/lists/:kind/delete', async (req, actor) => { const r = await lists.remove(req.params.kind, idsOf(req.body?.ids), actor); return { ...r, message: `${plural(r.deleted, 'record')} deleted${r.kept ? `, ${r.kept} kept because ${r.kept === 1 ? 'it is' : 'they are'} in use` : ''}` }; });
post('/lists/:kind/status', async (req, { colid }) => { if (!masterModels[req.params.kind]) throw fail('This list has no status'); const status = req.body?.status; if (!['Active', 'Inactive'].includes(status)) throw fail('Choose Active or Inactive'); const r = await masterModels[req.params.kind].updateMany({ colid, _id: { $in: idsOf(req.body.ids) } }, { $set: { status } }); return { message: `${plural(r.matchedCount, 'record')} set to ${status}` }; });
post('/lists/:kind/upload-check', async (req, actor) => ({ rows: (await lists.checkRows(req.params.kind, rowsOf(req.body?.rows), actor)).map(({ out, old, ...r }) => r) }));
post('/lists/:kind/upload', async (req, actor) => ({ results: await lists.upload(req.params.kind, rowsOf(req.body?.rows), actor) }));

/* ---------- applications and lead login ---------- */
get('/applications', async (req, { colid }) => link.unlinked(colid));
post('/applications/link', async (req, { colid }) => {
  const ids = idsOf(req.body?.ids); if (ids.length > 50) throw fail('Link at most 50 applications at a time'); const results = [];
  for (const a of await Application.find({ colid, _id: { $in: ids } }).lean()) { if (a.crmleadid) { results.push({ id: String(a._id), state: 'linked' }); continue; } const { samelogin, ...r } = await link.syncApplication(a, null, { force: req.body.force === true }); results.push({ id: String(a._id), name: a.name, ...r }); }
  return { results };
});

/* ---------- leads from email ---------- */
const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
get('/mail', async (req, { colid }) => {
  const [counts, mailboxes, rows, runs] = await Promise.all([mailCounts(colid), Config.find({ colid }).select('-secret -pop3Host -pop3Port').sort({ name: 1 }).lean(), MailAgent.find({ colid }).sort({ name: 1 }).lean(), MailRun.find({ colid }).sort({ createdAt: -1 }).limit(100).lean()]);
  const per = await Candidate.aggregate([{ $match: { colid, ...OPEN, agentid: { $ne: null } } }, { $group: { _id: { a: '$agentid', s: '$status' }, n: { $sum: 1 } } }]), count = (id, ...s) => per.filter(x => String(x._id.a) === String(id) && s.includes(x._id.s)).reduce((t, x) => t + x.n, 0);
  return { counts, mailboxes: mailboxes.map(m => ({ ...m, agents: rows.filter(a => String(a.configid) === String(m._id)).map(a => a.name) })), agents: rows.map(a => ({ ...a, running: !!a.runningat && Date.now() - a.runningat < 20 * 60000, mailbox: mailboxes.find(m => String(m._id) === String(a.configid)) || null, pending: count(a._id, 'Pending'), approved: count(a._id, 'Lead created', 'Duplicate recorded'), rejected: count(a._id, 'Rejected') })), runs };
});
post('/mail/mailboxes/save', async (req, { colid }) => {
  const b = req.body || {}, errors = {}, old = b.id ? await Config.findOne({ _id: oid(b.id), colid }).lean() : null; if (b.id && !old) throw fail('Mailbox not found', 404);
  const d = { colid, name: text(b.name), provider: text(b.provider).slice(0, 40), username: text(b.username), imapHost: key(b.imapHost), smtpHost: key(b.smtpHost), active: b.active !== false }, password = typeof b.password === 'string' ? b.password.trim() : '';
  if (!d.name) errors.name = 'Enter a name'; else if (await Config.exists({ colid, name: exact(d.name), ...(old ? { _id: { $ne: old._id } } : {}) })) errors.name = 'Another mailbox has this name';
  if (!d.username) errors.username = 'Enter the email address'; else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.username)) errors.username = 'Enter a valid email address';
  if (!d.imapHost) errors.imapHost = 'Enter the IMAP server, for example imap.gmail.com'; else if (!HOST.test(d.imapHost)) errors.imapHost = 'Enter a server name such as imap.gmail.com'; if (d.smtpHost && !HOST.test(d.smtpHost)) errors.smtpHost = 'Enter a server name such as smtp.gmail.com';
  for (const [f, def] of [['imapPort', 993], ['smtpPort', 465]]) { const n = Number(text(b[f]) || def); if (!Number.isInteger(n) || n < 1 || n > 65535) errors[f] = 'Enter a port from 1 to 65535'; else d[f] = n; }
  // A saved password is never sent to another server or address: it must be typed again.
  const moved = old && (key(old.username) !== key(d.username) || key(old.imapHost) !== d.imapHost || key(old.smtpHost) !== d.smtpHost);
  if (!password && (!old?.secret || moved)) errors.password = moved ? 'Enter the password again, because the address or server changed' : 'Enter the password or app password';
  invalid(errors); if (password) d.secret = intake.encrypt(password);
  const row = old ? await Config.findOneAndUpdate({ _id: old._id, colid }, { $set: d }, { new: true }) : await Config.create(d); return { _id: String(row._id), message: `${d.name} saved` };
});
post('/mail/mailboxes/check', async (req, { colid }) => {
  const c = await Config.findOne({ _id: oid(req.body?.id), colid }).lean(); if (!c) throw fail('Mailbox not found', 404); if (!c.imapHost || !c.secret) throw fail('Add the IMAP server and password first');
  let client; try { client = await intake.openMailbox(c); await client.connect(); const box = await client.mailboxOpen('INBOX', { readOnly: true }); return { message: `Connected. The inbox has ${plural(box.exists || 0, 'email')}.` }; } catch (e) { throw fail(agents.readable(e)); } finally { if (client) await client.logout().catch(() => {}); }
});
post('/mail/mailboxes/delete', async (req, { colid }) => {
  const id = oid(req.body?.id), used = await MailAgent.find({ colid, configid: id }).select('name').lean(); if (used.length) throw fail(`Used by the agent ${used.map(a => a.name).join(', ')}. Change or delete the agent first.`, 409);
  const { Template } = require('../Models/crm2leadformemailds'), { FollowupAgent } = require('../Models/crm2aiagentsds'), q = { colid, mailtype: 'smtp', configid: id }; if (await Template.exists(q) || await FollowupAgent.exists(q)) throw fail('An email template or a follow-up agent sends from this mailbox. Change it there first.', 409);
  const r = await Config.deleteOne({ _id: id, colid }); if (!r.deletedCount) throw fail('Mailbox not found', 404); return { message: 'Mailbox deleted' };
});
post('/mail/agents/save', async (req, { colid, email }) => {
  const b = req.body || {}, old = b.id ? await MailAgent.findOne({ _id: oid(b.id), colid }).lean() : null; if (b.id && !old) throw fail('Agent not found', 404); const d = await agents.cleanAgent(colid, b, old), set = { ...d, updatedby: email };
  set.nextrun = !d.enabled ? null : old?.enabled && old.nextrun && old.everyhours === d.everyhours ? old.nextrun : new Date(); const row = old ? await MailAgent.findOneAndUpdate({ _id: old._id, colid }, { $set: set }, { new: true }) : await MailAgent.create({ ...set, colid, createdby: email }); return { _id: String(row._id), message: `${d.name} saved` };
});
post('/mail/agents/switch', async (req, { colid, email }) => {
  const a = await MailAgent.findOne({ _id: oid(req.body?.id), colid }).lean(); if (!a) throw fail('Agent not found', 404); const enabled = req.body.enabled === true;
  if (enabled && !await Config.exists({ _id: a.configid, colid, active: true, imapHost: { $nin: [null, ''] } })) throw fail('Its mailbox is off, incomplete or deleted. Correct the mailbox first.');
  await MailAgent.updateOne({ _id: a._id, colid }, { $set: { enabled, nextrun: enabled ? new Date() : null, updatedby: email } }); return { message: enabled ? `${a.name} is on. It runs every ${plural(a.everyhours, 'hour')}.` : `${a.name} is off` };
});
post('/mail/agents/delete', async (req, { colid }) => { const r = await MailAgent.deleteOne({ _id: oid(req.body?.id), colid }); if (!r.deletedCount) throw fail('Agent not found', 404); return { message: 'Agent deleted. The emails it found stay in the lists.' }; });
post('/mail/agents/run', async (req, { colid, email }) => {
  const day = (v, end) => { const s = text(v); if (!s) return undefined; const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T${end ? '23:59:59' : '00:00:00'}+05:30`) : NaN; if (Number.isNaN(+d)) throw fail('Enter a valid date', 400, { [end ? 'to' : 'from']: 'Enter a valid date' }); return d; }, from = day(req.body?.from), to = day(req.body?.to, true);
  if (from && to && from > to) throw fail('The from date is after the to date', 400, { to: 'Must be on or after the from date' }); if (from && from > new Date()) throw fail('The from date is in the future', 400, { from: 'Choose today or earlier' });
  const r = await agents.run(oid(req.body?.id), { colid, by: email, from, to }); return { run: r, message: r.status === 'Done' ? `Read ${plural(r.scanned, 'email')}: ${r.matched} matched, ${r.added} new to review` : '' };
});
get('/mail/emails', async (req, { colid }) => {
  const { bucket, agentid, q, from, to } = req.query, query = { colid, ...OPEN, status: BUCKET[bucket] || { $ne: 'Processing' } }, page = Math.max(1, Math.min(100000, Number(req.query.page) || 1)), size = 24; if (text(agentid)) query.agentid = oid(agentid);
  const and = []; if (text(q)) { const m = new RegExp(text(q).slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); and.push({ $or: ['name', 'email', 'phone', 'subject'].map(f => ({ [f]: m })) }); }
  const range = {}; if (/^\d{4}-\d{2}-\d{2}$/.test(text(from))) range.$gte = new Date(`${from}T00:00:00+05:30`); if (/^\d{4}-\d{2}-\d{2}$/.test(text(to))) range.$lte = new Date(`${to}T23:59:59+05:30`); if (Object.keys(range).length) and.push(require('../utils/crm2MailRange').storedMailRange(range)); if (and.length) query.$and = and;
  const [rows, total, counts] = await Promise.all([Candidate.find(query).select('name email phone subject body status sentat receivedat createdAt reviewedby reviewedat agentid leadid').sort({ receivedat: -1, _id: -1 }).skip((page - 1) * size).limit(size).lean(), Candidate.countDocuments(query), mailCounts(colid)]);
  return { rows: rows.map(r => ({ ...r, body: String(r.body || '').slice(0, 6000) })), total, pages: Math.max(1, Math.ceil(total / size)), counts };
});
post('/mail/emails/save', async (req, { colid }) => {
  const b = req.body || {}, errors = {}, name = text(b.name).slice(0, 150), phone = text(b.phone), n = phone.replace(/\D/g, ''); if (!name) errors.name = 'Enter the name'; if (!/^[+\d\s().-]+$/.test(phone) || n.length < 7 || n.length > 15) errors.phone = 'Enter 7 to 15 digits'; invalid(errors);
  const r = await Candidate.updateOne({ _id: oid(b.id), colid, status: { $in: ['Pending', 'Rejected'] }, ...OPEN }, { $set: { name, phone } }); if (!r.matchedCount) throw fail('This email was already reviewed. Refresh the list.', 409); return { message: 'Details saved' };
});
post('/mail/emails/review', async (req, actor) => { const results = await agents.review(actor, idsOf(req.body?.ids), req.body?.action, req.body || {}), ok = results.filter(r => !r.error).length; return { results, message: `${plural(ok, 'email')} ${{ approve: 'approved', reject: 'rejected', restore: 'moved back to pending' }[req.body.action]}${results.length > ok ? `, ${results.length - ok} not done` : ''}` }; });
post('/mail/emails/delete', async (req, { colid, email }) => { const r = await Candidate.updateMany({ colid, _id: { $in: idsOf(req.body?.ids) }, status: { $ne: 'Processing' }, ...OPEN }, { $set: { deletedat: new Date(), deletedby: email } }); return { message: `${plural(r.modifiedCount, 'email')} removed from the list. Leads are not deleted.` }; });
module.exports = router;

// Walk-in leads on CRM 2 Admin Dashboard 2 (?view=walkins): leads who came to campus (campuswalkin = true).
// The institution and the user always come from the login token, and every query is limited to that institution's walk-ins.
const router = require('express').Router();
const jwt = require('jsonwebtoken');
const User = require('../Models/user');
const Program = require('../Models/mprograms');
const { Lead, masterModels } = require('../Models/crm2ds');
const { Address } = require('../Models/crm2configurationds');
const { Mapping } = require('../Models/crm2programds');
const { Token } = require('../Models/crm2campusqueue');
const Application = require('../Models/admissionapplicationdynamic');
const { canOpen } = require('../services/crm2PageAccess');
const { findAutoCounselor } = require('../utils/crm2AutoCounselor');
const leads = require('./crm2ctlrds');

const PAGES = ['/crm2-admin-dashboard-2', '/crm2-campus-walkin-leads'], PAGE = 24;
const text = value => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exact = value => new RegExp(`^${escape(text(value))}$`, 'i');
const validId = value => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
const fail = (message, status = 400, extra) => Object.assign(new Error(message), { status, extra });
const none = { $in: ['', null] }, notInactive = { $ne: 'No' };
const dayOf = date => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
const start = day => new Date(`${day}T00:00:00+05:30`), after = day => new Date(+start(day) + 864e5);
const staffRole = { $exists: true, $nin: [/^(Student|Agent|Publisher)$/i, '', null] };
const wrap = handler => async (req, res) => {
  try {
    let identity;
    try { identity = jwt.verify(text(req.get('authorization')).replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET); } catch { throw fail('Sign in to continue', 401); }
    const colid = Number(identity.colid), email = text(identity.user || identity.email).toLowerCase();
    if (!Number.isFinite(colid) || colid <= 0 || !email) throw fail('Sign in to continue', 401);
    const actor = await User.findOne({ colid, email: exact(email) }).select('_id role colid email name').lean();
    if (!text(actor?.role) || /^(Student|Agent|Publisher)$/i.test(actor.role) || !await canOpen({ ...actor, colid }, PAGES)) throw fail('You do not have access to Walk-in leads', 403);
    res.json(await handler(req, { colid, email: actor.email || email, scope: { colid, campuswalkin: true } }));
  } catch (err) {
    res.status(err.code === 11000 ? 409 : err.status || 400).json({ message: err.code === 11000 ? 'A lead with this email or phone already exists' : err.message, ...err.extra });
  }
};
const day = (value, label) => {
  const v = text(value); if (!v) return '';
  const date = new Date(v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(+date) || date.toISOString().slice(0, 10) !== v) throw fail(`Choose a valid ${label} date`);
  return v;
};

// The figures at the top of the screen are also its filters, so both use the same conditions.
const VIEWS = {
  all: () => ({}),
  unassigned: () => ({ active: notInactive, counselloremail: none }),
  today: c => ({ $or: [{ dateadded: { $gte: start(c.today) } }, { _id: { $in: c.visited } }] }),
  followup: c => ({ active: notInactive, admitted: { $ne: 'Yes' }, followupdate: { $ne: null, $lt: after(c.today) } }),
  admitted: () => ({ admitted: 'Yes' }),
  inactive: () => ({ active: 'No' })
};
async function context(colid) { const today = dayOf(new Date()); return { today, visited: await Token.distinct('leadid', { colid, day: today }) }; }

router.get('/summary', wrap(async (req, { colid, scope }) => {
  const c = await context(colid), from = dayOf(new Date(+start(c.today) - 13 * 864e5 + 432e5)), keys = Object.keys(VIEWS);
  const [counts, tokens, programs, sources, daily] = await Promise.all([
    Promise.all(keys.map(key => Lead.countDocuments({ ...scope, ...VIEWS[key](c) }))),
    Token.aggregate([{ $match: { colid, day: c.today } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    Lead.aggregate([{ $match: scope }, { $unwind: '$programsinterested' }, { $group: { _id: { code: '$programsinterested.programcode', lead: '$_id' }, program: { $first: '$programsinterested.program' } } }, { $group: { _id: '$_id.code', program: { $first: '$program' }, n: { $sum: 1 } } }, { $sort: { n: -1, _id: 1 } }]),
    Lead.aggregate([{ $match: scope }, { $group: { _id: { $ifNull: ['$source', ''] }, n: { $sum: 1 } } }, { $sort: { n: -1, _id: 1 } }]),
    Lead.aggregate([{ $match: { ...scope, dateadded: { $gte: start(from) } } }, { $group: { _id: { $dateToString: { date: '$dateadded', format: '%Y-%m-%d', timezone: 'Asia/Kolkata' } }, n: { $sum: 1 } } }])
  ]);
  const queue = Object.fromEntries(['Waiting', 'Serving', 'Completed'].map(s => [s, tokens.find(t => t._id === s)?.n || 0])), byDay = new Map(daily.map(d => [d._id, d.n]));
  return {
    today: c.today, counts: Object.fromEntries(keys.map((key, i) => [key, counts[i]])), queue,
    programs: programs.map(p => ({ programcode: p._id, program: p.program, n: p.n })), sources: sources.map(s => ({ name: s._id, n: s.n })),
    daily: Array.from({ length: 14 }, (_, i) => { const d = dayOf(new Date(+start(from) + i * 864e5 + 432e5)); return { day: d, n: byDay.get(d) || 0 }; })
  };
}));

function listQuery(query, scope, c) {
  const view = text(query.view) || 'all', and = [];
  if (!Object.hasOwn(VIEWS, view)) throw fail('Choose a valid filter');
  and.push(VIEWS[view](c));
  const q = text(query.search).slice(0, 100), digits = q.replace(/\D/g, '');
  if (q) {
    const rx = new RegExp(escape(q), 'i');
    and.push({ $or: [{ name: rx }, { email: rx }, { phone: rx }, ...(digits.length >= 4 && /^[+\d\s().-]+$/.test(q) ? [{ phonekey: new RegExp(digits) }] : [])] });
  }
  if (text(query.program)) and.push({ 'programsinterested.programcode': text(query.program) });
  for (const field of ['source', 'pipeline']) if (text(query[field])) and.push({ [field]: text(query[field]) });
  if (text(query.counsellor)) and.push({ counselloremail: exact(query.counsellor) });
  const from = day(query.from, 'from'), to = day(query.to, 'to');
  if (from && to && from > to) throw fail('The from date must be on or before the to date');
  if (from || to) and.push({ dateadded: { ...(from ? { $gte: start(from) } : {}), ...(to ? { $lt: after(to) } : {}) } });
  return { ...scope, $and: and };
}
const SHOWN = 'name email phone academicyear programsinterested source utmsource pipeline type city state country counsellorname counselloremail telecallername telecalleremail active admitted dateadded createdAt followupdate stage';
router.get('/list', wrap(async (req, { colid, scope }) => {
  const c = await context(colid), query = listQuery(req.query, scope, c), all = req.query.all === 'Yes';
  const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
  const [rows, total] = await Promise.all([
    Lead.find(query).select(SHOWN).sort({ dateadded: -1, _id: -1 }).skip(all ? 0 : (page - 1) * PAGE).limit(all ? 10000 : PAGE).lean(), Lead.countDocuments(query)
  ]);
  const tokens = await Token.find({ colid, day: c.today, leadid: { $in: rows.map(r => r._id) } }).select('leadid number status program programcode level title counter').sort({ createdAt: 1 }).lean();
  return { data: rows.map(r => ({ ...r, tokens: tokens.filter(t => String(t.leadid) === String(r._id)) })), total, page, pages: Math.max(1, Math.ceil(total / PAGE)), pagesize: PAGE, today: c.today };
}));

router.get('/options', wrap(async (req, { colid, scope }) => {
  const names = kind => masterModels[kind].find({ colid }).select('name').sort({ name: 1 }).lean().then(rows => [...new Set(rows.map(r => r.name).filter(Boolean))]);
  const [sources, pipelines, types, ratings, counsellors, countries] = await Promise.all([names('source'), names('pipeline'), names('type'), names('leadrating'),
    Lead.aggregate([{ $match: { ...scope, counselloremail: { $nin: ['', null] } } }, { $group: { _id: { $toLower: '$counselloremail' }, name: { $first: '$counsellorname' } } }, { $sort: { name: 1 } }]),
    Address.distinct('country', { colid })]);
  return { sources, pipelines, types, ratings, countries: countries.filter(Boolean).sort(), counsellors: counsellors.map(c => ({ email: c._id, name: c.name || c._id })) };
}));
router.get('/places', wrap(async (req, { colid }) => {
  const country = text(req.query.country), state = text(req.query.state);
  if (!country) throw fail('Choose a country');
  return { data: (await Address.distinct(state ? 'city' : 'state', { colid, country, ...(state ? { state } : {}) })).filter(Boolean).sort() };
}));
router.get('/programs', wrap(async (req, { colid }) => {
  const rx = new RegExp(escape(text(req.query.search).slice(0, 100)), 'i');
  return { data: await Program.find({ colid, programcode: { $nin: ['', null] }, year: { $nin: ['', null] }, $or: [{ program: rx }, { programcode: rx }, { year: rx }] }).select('program programcode year').sort({ year: -1, program: 1 }).limit(100).lean() };
}));
router.get('/people', wrap(async (req, { colid }) => {
  const rx = new RegExp(escape(text(req.query.search).slice(0, 100)), 'i');
  return { data: await User.find({ colid, role: req.query.kind === 'telecaller' ? /^telecaller$/i : staffRole, email: { $type: 'string', $ne: '' }, $or: [{ name: rx }, { email: rx }] }).select('name email').sort({ name: 1 }).limit(100).lean() };
}));

/* ---------- add ---------- */
const FIELDS = ['name', 'email', 'phone', 'source', 'pipeline', 'type', 'country', 'state', 'city', 'counselloremail'];
async function programOf(colid, input) {
  const programcode = text(input.programcode), year = text(input.academicyear);
  if (!programcode) throw fail('Choose the program the visitor asked about');
  const program = await Program.findOne({ colid, programcode, ...(year ? { year } : {}) }).sort({ year: -1 }).lean();
  if (!program?.year) throw fail(`Program ${programcode}${year ? ` (${year})` : ''} is not in Program master`);
  return { academicyear: program.year, program: program.program, programcode: program.programcode, priority: 1 };
}
async function addWalkin(input, { colid, email }, feedback = {}, options = {}) {
  const body = Object.fromEntries(FIELDS.map(f => [f, text(input[f])]).filter(([, v]) => v));
  for (const [field, label] of [['name', 'name'], ['email', 'email'], ['phone', 'mobile number']]) if (!body[field]) throw fail(`Enter the ${label}`);
  const program = await programOf(colid, input);
  const saved = await leads.saveLead({ ...body, academicyear: program.academicyear, programsinterested: [program], user: email, ...(input.autoassign === true && !body.counselloremail ? { autoassign: true } : {}) }, colid, '', null, feedback, options);
  await Lead.updateOne({ _id: saved._id, colid }, { $set: { campuswalkin: true } });
  return saved;
}
router.post('/save', wrap(async (req, actor) => {
  const feedback = {};
  try { const saved = await addWalkin(req.body || {}, actor, feedback); return { id: String(saved._id), name: saved.name, counsellor: saved.counsellorname || '', warning: feedback.assignmentwarning ? 'No counsellor matches this program and place. Assign one yourself.' : '' }; }
  catch (err) {
    if (err.status !== 409) throw err;
    // The visitor is already a lead: offer to mark that lead as a walk-in instead of failing.
    const phone = text(req.body.phone).replace(/\D/g, '');
    const matches = await Lead.find({ colid: actor.colid, $or: [{ email: exact(req.body.email) }, ...(phone ? [{ phonekey: phone }] : [])] }).select('name email phone campuswalkin').limit(3).lean();
    throw fail(matches.length === 1 ? 'This visitor is already a lead.' : 'The email and mobile number belong to different leads. Check them.', 409, matches.length === 1 ? { existing: { id: String(matches[0]._id), name: matches[0].name, email: matches[0].email, phone: matches[0].phone, walkin: !!matches[0].campuswalkin } } : {});
  }
}));
router.post('/mark', wrap(async (req, { colid, email }) => {
  if (!validId(req.body?.id)) throw fail('Choose a lead');
  const program = await programOf(colid, req.body);
  const lead = await Lead.findOneAndUpdate({ _id: req.body.id, colid }, { $set: { campuswalkin: true, active: 'Yes', updatedby: email } }, { new: true }).select('name').lean();
  if (!lead) throw fail('Lead not found', 404);
  await Lead.updateOne({ _id: lead._id, colid, programsinterested: { $not: { $elemMatch: { academicyear: program.academicyear, programcode: program.programcode } } } }, { $push: { programsinterested: { academicyear: program.academicyear, program: program.program, programcode: program.programcode } } });
  return { id: String(lead._id), name: lead.name };
}));
router.post('/upload', wrap(async (req, actor) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  if (!rows.length || rows.length > 100) throw fail('Send between 1 and 100 rows at a time');
  const errors = []; let saved = 0;
  for (const [i, row] of rows.entries()) {
    try { await addWalkin({ ...row, autoassign: /^yes$/i.test(text(row?.autoassign)) }, actor, {}, { autoCreateUploadMasters: true }); saved++; }
    catch (err) { errors.push({ row: Number(row?.row) || i + 2, message: err.status === 409 || err.code === 11000 ? 'This email or mobile number is already a lead' : err.message }); }
  }
  return { saved, errors };
}));

/* ---------- change, assign, delete ---------- */
async function selected(body, scope) {
  const ids = Array.isArray(body?.ids) ? [...new Set(body.ids)] : [];
  if (!ids.length || ids.length > 500 || !ids.every(validId)) throw fail('Select between 1 and 500 walk-in leads');
  const rows = await Lead.find({ ...scope, _id: { $in: ids } }).select('name counselloremail programsinterested country state city admitted').lean();
  if (rows.length !== ids.length) throw fail('Some of the selected leads are no longer walk-in leads. Refresh and select again.', 409);
  return { ids, rows };
}
router.post('/update', wrap(async (req, { colid, email, scope }) => {
  const { ids } = await selected(req.body, scope), field = text(req.body.field), value = text(req.body.value), set = { updatedby: email };
  if (field === 'counselloremail' || field === 'telecalleremail') {
    const caller = field === 'telecalleremail', person = value && await User.findOne({ colid, email: exact(value), role: caller ? /^telecaller$/i : staffRole }).select('name email').lean();
    if (!person) throw fail(caller ? 'Choose a telecaller' : 'Choose a counsellor');
    Object.assign(set, caller ? { telecallername: person.name, telecalleremail: person.email, telecallerassignedat: new Date() } : { counsellorname: person.name, counselloremail: person.email, counsellorassignedat: new Date() });
  } else if (['source', 'pipeline', 'type'].includes(field)) {
    if (!value || !await masterModels[field].exists({ colid, name: value })) throw fail(`Choose a ${field === 'pipeline' ? 'pipeline stage' : field} from the list`);
    set[field] = value;
  } else if (field === 'active' && ['Yes', 'No'].includes(value)) set.active = value;
  else throw fail('Choose what to change');
  const result = await Lead.updateMany({ ...scope, _id: { $in: ids } }, { $set: set }, { runValidators: true });
  return { updated: result.matchedCount };
}));
router.post('/auto-assign', wrap(async (req, { colid, email, scope }) => {
  const { rows } = await selected(req.body, scope); let assigned = 0, already = 0; const unmatched = [];
  for (const lead of rows) {
    if (text(lead.counselloremail)) { already++; continue; }
    const person = await findAutoCounselor({ Mapping, User }, colid, lead);
    if (!person) { unmatched.push(lead.name); continue; }
    // Only fills an empty counsellor, so a manual assignment made meanwhile is never replaced.
    const result = await Lead.updateOne({ ...scope, _id: lead._id, counselloremail: none }, { $set: { ...person, counsellorassignedat: new Date(), updatedby: email } });
    if (result.modifiedCount) assigned++; else already++;
  }
  return { assigned, already, unmatched };
}));
router.post('/delete', wrap(async (req, { colid, scope }) => {
  const { ids, rows } = await selected(req.body, scope);
  const [open, applied] = await Promise.all([
    Token.distinct('leadid', { colid, day: dayOf(new Date()), leadid: { $in: ids }, status: { $in: ['Waiting', 'Serving'] } }), Application.distinct('crmleadid', { colid, crmleadid: { $in: ids } })]);
  const queued = new Set(open.map(String)), applications = new Set(applied.map(String)), kept = [], remove = [];
  for (const lead of rows) {
    const id = String(lead._id), reason = lead.admitted === 'Yes' ? 'already admitted' : applications.has(id) ? 'has an application' : queued.has(id) ? 'is in today\'s queue' : '';
    if (reason) kept.push({ name: lead.name, reason }); else remove.push(lead._id);
  }
  const result = remove.length ? await Lead.deleteMany({ ...scope, _id: { $in: remove }, admitted: { $ne: 'Yes' } }) : { deletedCount: 0 };
  return { deleted: result.deletedCount, kept };
}));
router.post('/interaction', wrap(async (req, { colid, email }) => {
  const b = req.body || {};
  if (!validId(b.leadid)) throw fail('Choose a lead');
  const next = day(b.nextfollowupdate, 'follow-up');
  if (next && next < dayOf(new Date())) throw fail('The follow-up date cannot be in the past');
  if (text(b.details).length > 2000) throw fail('Keep the notes under 2,000 characters');
  await leads.saveInteraction({ leadid: b.leadid, details: text(b.details), interactiontype: text(b.interactiontype), reachable: text(b.reachable), mode: text(b.mode), contact: text(b.contact), rating: text(b.rating), pipeline: text(b.pipeline), nextfollowupdate: next, user: email }, colid, { campuswalkin: true });
  return { saved: true };
}));
module.exports = router;

// Fees reports API, mounted at /api/v2/fee-structure-dashboard/reports behind the Fees dashboard admin guard
// (req.actor and req.colid come from there). Changing ledger entries also needs the matching original page in Menu access.
const router = require('express').Router();
const mongoose = require('mongoose');
const Ledger = require('../Models/ledgerstud');
const Log = require('../Models/feeledgerlogds');
const User = require('../Models/user');
const Fees = require('../Models/fees');
const daily = require('../services/feesTemplateReports');
const R = require('../services/feesReports');
const Pending = require('../services/pendingFees');

const { fail, text, money } = R;
const PAGES = { master: '/studentledgermaster', crud: '/studentledgercrud', adjust: '/studentledgeradjustment' };
const NAMES = { master: 'Student ledger master', crud: 'Student ledger CRUD', adjust: 'Student ledger adjustment' };
const run = fn => async (req, res) => {
  try { await fn(req, res); } catch (e) {
    const status = e.status || (e.code === 11000 ? 409 : ['ValidationError', 'CastError'].includes(e.name) ? 400 : 500);
    if (status === 500) console.error('Fees reports', e);
    res.status(status).json({ success: false, message: status === 500 ? 'Something went wrong. Please try again.' : e.message, ...(e.extra || {}) });
  }
};
const can = async (actor, screen) => {
  if (/^(sysadmin|all)$/i.test(actor.role)) return true;
  const path = PAGES[screen], ex = await require('../Models/userPageExclusion').findOne({ colid: actor.colid, userid: actor._id, role: actor.role }).lean();
  if (ex?.denied?.includes(path)) return false;
  return !!(await require('../Models/menuaccessds').exists({ colid: actor.colid, role: actor.role, path, access: 'Allow' }) || await require('../services/additionalAccess').hasPage(actor, path));
};
const need = async (req, screen) => {
  if (!Object.hasOwn(PAGES, screen)) throw fail('Unknown screen');
  if (!await can(req.actor, screen)) throw fail(`You can view this report. To make changes, ask an admin to grant ${NAMES[screen]} (${PAGES[screen]}) in Menu access.`, 403);
};
const oid = v => { if (typeof v !== 'string' || !mongoose.isValidObjectId(v)) throw fail('Select a valid ledger entry'); return new mongoose.Types.ObjectId(v); };
const who = req => ({ user: req.actor.email || '', username: req.actor.name || '' });
const shown = v => (v instanceof Date ? new Date(+v + 330 * 60000).toISOString().slice(0, 10) : v ?? '');
const log = (req, row, action, screen, changes = [], remarks = '') => ({ colid: req.colid, ledgerid: String(row._id), action, screen, regno: row.regno, student: row.student, feeitem: row.feeitem, changes, remarks, ...who(req) });
const same = (saved, was) => ['amount', 'paid', 'concession'].every(f => money(saved[f]) === money(was?.[f]));
// The save only goes through if the money on the entry has not changed since it was read.
const unchanged = row => Object.fromEntries(['amount', 'paid', 'concession'].map(f => [f, row[f] === undefined ? { $exists: false } : row[f]]));

/* ---------- dashboard cards ---------- */
router.get('/summary', run(async (req, res) => {
  const colid = req.colid, year = text(req.query.academicyear), base = { colid, ...(year ? { academicyear: year } : {}) };
  const today = R.indiaToday(), start = R.indiaStart(today), month = R.indiaStart(`${today.slice(0, 7)}-01`);
  const n = f => ({ $convert: { input: `$${f}`, to: 'double', onError: 0, onNull: 0 } }), when = (c, v) => ({ $sum: { $cond: [c, v, 0] } });
  const overdue = { $and: [{ $gt: [n('balance'), 0] }, { $ne: [{ $ifNull: ['$duedate', null] }, null] }, { $lt: ['$duedate', start] }] };
  const partial = { $and: [{ $gt: [n('paid'), 0] }, { $gt: [n('balance'), 0] }, { $ne: ['$feetransferretired', true] }] };
  const [[l], people, [f], [m], waiting, access, institution, ...rights] = await Promise.all([
    Ledger.aggregate([{ $match: base }, { $group: { _id: null, entries: { $sum: 1 }, amount: { $sum: n('amount') }, paid: { $sum: n('paid') }, concession: { $sum: n('concession') }, balance: { $sum: n('balance') }, overdue: when(overdue, 1), overdueamount: when(overdue, n('balance')), partial: when(partial, 1), partialbalance: when(partial, n('balance')) } }]),
    Ledger.aggregate([{ $match: base }, { $group: { _id: '$regno' } }, { $count: 'n' }]),
    Fees.aggregate([{ $match: base }, { $group: { _id: null, items: { $sum: 1 }, amount: { $sum: n('amount') } } }]),
    Ledger.aggregate([{ $match: { colid, paiddate: { $gte: month } } }, { $group: { _id: null, count: { $sum: 1 }, paid: { $sum: n('paid') } } }]),
    Ledger.countDocuments({ ...base, status: 'Added' }), R.access(colid, req.actor),
    require('../Models/insdetails').findOne({ colid }).select('institutionname logolink address').lean(),
    can(req.actor, 'master'), can(req.actor, 'crud'), can(req.actor, 'adjust')
  ]);
  const round = o => Object.fromEntries(Object.entries(o || {}).filter(([k]) => k !== '_id').map(([k, v]) => [k, money(v)]));
  res.json({ year, today, ledger: { entries: 0, amount: 0, paid: 0, concession: 0, balance: 0, overdue: 0, overdueamount: 0, partial: 0, partialbalance: 0, ...round(l), students: people[0]?.n || 0, waiting },
    fees: { items: 0, amount: 0, ...round(f) }, month: { count: 0, paid: 0, ...round(m) }, programs: access.codes.length, allprograms: access.all, institution: institution || {}, can: { master: rights[0], crud: rights[1], adjust: rights[2] } });
}));
router.get('/options', run(async (req, res) => {
  const source = req.query.source === 'fees' ? 'fees' : 'ledger', data = await R.options(source, req.colid);
  if (req.query.access === '1') { const a = await R.access(req.colid, req.actor); data.departments = [...new Set(Object.values(a.departments))].sort(); data.options.programcode = data.options.programcode.filter(c => a.codes.includes(c)); }
  res.json(data);
}));
router.get('/values', run(async (req, res) => res.json({ values: await R.values(req.colid, text(req.query.field), req.query.search) })));

/* ---------- receipt search ---------- */
const receipts = require('../services/feeReceiptSearch');
router.get('/receipts/values', run(async (req, res) => res.json({ values: await receipts.values(req.colid, text(req.query.field), req.query.search) })));
router.post('/receipts', run(async (req, res) => res.json(await receipts.search(req.colid, req.body || {}))));

/* ---------- daily collection (receipts) ---------- */
const dailyKind = v => { if (!['daily-student', 'daily-user'].includes(v)) throw fail('Unknown report', 404); return v; };
router.get('/daily/:kind/options', run(async (req, res) => { const { fields, options, years, note } = await daily.options(dailyKind(req.params.kind), req.colid); res.json({ fields, options, years, note }); }));
router.get('/daily/:kind/values', run(async (req, res) => {
  const kind = dailyKind(req.params.kind), field = text(req.query.field);
  if (!Object.hasOwn(daily.definitions[kind].filters, field)) throw fail('That field cannot be searched');
  res.json({ values: await daily.fieldOptions(kind, req.colid, field, text(req.query.search).slice(0, 80)) });
}));
router.post('/daily/:kind', run(async (req, res) => {
  const kind = dailyKind(req.params.kind), r = R.range(req.body, true), filters = req.body.filters || {}, allowed = daily.definitions[kind].filters;
  if (r.$lt - r.$gte > 366 * 86400000) throw fail('Choose a period of up to one year');
  R.filterQuery(filters, Object.keys(allowed));
  if (!['Active', 'Cancelled', 'All', undefined].includes(req.body.receiptstatus)) throw fail('Choose a receipt status');
  const data = await daily.load(kind, req.colid, { year: text(req.body.year), from: r.$gte.toISOString(), to: new Date(+r.$lt - 1).toISOString(), receiptstatus: req.body.receiptstatus || 'Active',
    filters: Object.entries(filters).filter(([, v]) => v.length).map(([field, v]) => ({ field, operator: 'equals', values: v })) });
  res.json({ rows: data.rows, details: kind === 'daily-user' ? data.details : undefined, columns: data.columns, note: daily.definitions[kind].note });
}));

/* ---------- student ledger ---------- */
router.post('/ledger/students', run(async (req, res) => res.json(await R.students(req.colid, req.body))));
router.post('/ledger/list', run(async (req, res) => {
  const q = { ...R.filterQuery(req.body.filters, R.LEDGER_FILTERS), colid: req.colid }, search = text(req.body.search).slice(0, 80), r = R.range(req.body);
  if (r) q.classdate = r;
  if (search) { const rx = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' }; q.$or = ['student', 'regno', 'user', 'feeitem', 'feeid', 'paydetails'].map(f => ({ [f]: rx })); }
  const [rows, totals, names] = await Promise.all([Ledger.find(q).select('-refundMetadataBaseline -refundpaymenthistory').sort({ classdate: -1, _id: -1 }).limit(R.ROWS + 1).lean(), R.totalsOf(Ledger, q), R.programNames(req.colid)]);
  res.json({ rows: rows.slice(0, R.ROWS).map(r => ({ ...r, program: r.program || names.get(text(r.programcode))?.program || '' })), totals, truncated: rows.length > R.ROWS, limit: R.ROWS });
}));
router.get('/ledger/find-student', run(async (req, res) => {
  const s = text(req.query.search).slice(0, 80); if (s.length < 2) return res.json({ students: [] });
  const rx = { $regex: s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  const list = await User.find({ colid: req.colid, role: /^student$/i, $or: [{ name: rx }, { regno: rx }, { email: rx }] }).select('name regno email program programcode semester regulation admissionyear academicyear institution Major minorsub').sort({ name: 1 }).limit(20).lean();
  res.json({ students: list.map(u => ({ student: u.name || '', regno: u.regno || '', user: u.email || '', program: u.program || '', programcode: u.programcode || '', semester: text(u.semester), regulation: u.regulation || '', admissionyear: u.admissionyear || '', academicyear: u.academicyear || '', institution: u.institution || '', major: u.Major || '', minor: u.minorsub || '' })) });
}));
// Reg nos that are neither a student nor already in the ledger.
const unknown = async (colid, regnos) => {
  const list = [...new Set(regnos)], ok = new Set([...await User.distinct('regno', { colid, role: /^student$/i, regno: { $in: list } }), ...await Ledger.distinct('regno', { colid, regno: { $in: list } })].map(text));
  return new Set(list.filter(r => !ok.has(r)));
};
const twins = async (colid, rows, except) => {
  const found = await Ledger.find({ colid, regno: { $in: [...new Set(rows.map(r => r.regno))] }, academicyear: { $in: [...new Set(rows.map(r => r.academicyear))] }, ...(except ? { _id: { $ne: except } } : {}) }).select('academicyear regno semester feegroup feeitem feecategory installment').lean();
  return new Set(found.map(R.sameKey));
};
const complete = (set, req, names) => ({ ...set, user: set.user || req.actor.email || 'NA', name: set.name || req.actor.name || req.actor.email || 'NA', program: set.program || names.get(text(set.programcode))?.program || '', paid: set.paid || 0, concession: set.concession || 0, colid: req.colid });
router.post('/ledger/save', run(async (req, res) => {
  const screen = req.body.screen; await need(req, screen); if (screen === 'adjust') throw fail('Unknown screen');
  const current = req.body.id ? await Ledger.findOne({ _id: oid(req.body.id), colid: req.colid }).lean() : null;
  if (req.body.id && !current) throw fail('This entry no longer exists. Refresh the list.', 404);
  const { set, errors } = R.cleanEntry(req.body.values, current);
  if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, { errors });
  const next = { ...(current || {}), ...set };
  if ((!current || text(set.regno ?? current.regno) !== text(current.regno)) && (await unknown(req.colid, [next.regno])).size) throw fail('No student has this reg no', 400, { errors: { regno: 'No student has this reg no' } });
  if (req.body.allowsame !== true && (!current || R.sameKey(next) !== R.sameKey(current)) && (await twins(req.colid, [next], current?._id)).has(R.sameKey(next)))
    throw fail(`${next.student} already has ${next.feeitem} for ${next.academicyear}${next.semester ? `, semester ${next.semester}` : ''}.`, 409, { code: 'SAME' });
  if (!current) {
    const row = await Ledger.create(complete(set, req, await R.programNames(req.colid)));
    await Log.create(log(req, row, 'Added', screen, [{ field: 'amount', from: '', to: row.amount }]));
    return res.json({ success: true, row });
  }
  const changes = Object.keys(set).filter(f => String(shown(set[f])) !== String(shown(current[f])) && !(!set[f] && !current[f])).map(f => ({ field: f, from: shown(current[f]), to: shown(set[f]) }));
  if (!changes.length) return res.json({ success: true, row: current, unchanged: true });
  if (!same(current, req.body.was)) throw fail('The amounts on this entry were changed by someone else. Close, refresh and try again.', 409);
  const $set = {}, $unset = {};
  for (const c of changes) if (set[c.field] === null) $unset[c.field] = 1; else $set[c.field] = set[c.field];
  const row = await Ledger.findOneAndUpdate({ _id: current._id, colid: req.colid, ...unchanged(current) }, { ...(Object.keys($set).length ? { $set } : {}), ...(Object.keys($unset).length ? { $unset } : {}) }, { new: true, runValidators: true }).lean();
  if (!row) throw fail('The amounts on this entry were changed by someone else. Close, refresh and try again.', 409);
  await Log.create(log(req, row, 'Edited', screen, changes));
  res.json({ success: true, row });
}));
router.post('/ledger/delete', run(async (req, res) => {
  const screen = req.body.screen; await need(req, screen); if (screen === 'adjust') throw fail('Unknown screen');
  const list = req.body.ids, remarks = text(req.body.remarks);
  if (!Array.isArray(list) || !list.length) throw fail('Select the entries to delete');
  if (list.length > 1000) throw fail('Delete up to 1,000 entries at a time');
  if (remarks.length < 5 || remarks.length > 500) throw fail('Give a reason of at least 5 characters', 400, { errors: { remarks: 'Give a reason of at least 5 characters' } });
  const rows = await Ledger.find({ _id: { $in: list.map(oid) }, colid: req.colid }).lean(), free = rows.filter(r => !(Number(r.paid) > 0));
  if (!rows.length) throw fail('These entries no longer exist. Refresh the list.', 404);
  if (!free.length) throw fail(rows.length === 1 ? 'This entry has a payment, so it cannot be deleted. Cancel or refund the payment first.' : 'All the selected entries have a payment, so they cannot be deleted.', 409);
  // Logged first, one by one, so an entry is never removed without a record; a payment made meanwhile keeps the entry.
  let deleted = 0;
  for (const row of free) {
    const entry = await Log.create(log(req, row, 'Deleted', screen, Object.keys(row).filter(f => R.ALL_FIELDS.includes(f) || f === 'balance').map(f => ({ field: f, from: shown(row[f]), to: '' })), remarks));
    const r = await Ledger.deleteOne({ _id: row._id, colid: req.colid, ...unchanged(row) });
    if (r.deletedCount) deleted++; else await Log.deleteOne({ _id: entry._id });
  }
  res.json({ success: true, deleted, kept: rows.length - deleted });
}));
router.post('/ledger/bulk', run(async (req, res) => {
  const screen = req.body.screen; await need(req, screen); if (screen === 'adjust') throw fail('Unknown screen');
  const input = req.body.rows;
  if (!Array.isArray(input) || !input.length) throw fail('The file has no rows');
  if (input.length > 2000) throw fail('Upload up to 2,000 rows at a time');
  const byName = new Map(R.ALL_FIELDS.flatMap(f => [[f.toLowerCase(), f], [R.nameOf(f).toLowerCase().replace(/\s+/g, ''), f]]));
  const errors = [], good = [], seen = new Map();
  input.forEach((raw, i) => {
    const row = {}; for (const [k, v] of Object.entries(raw || {})) { const f = byName.get(text(k).toLowerCase().replace(/[\s*]+/g, '')); if (f && v !== '') row[f] = v; }
    const n = i + 2;
    if (/^SAMPLE/i.test(text(row.regno))) return errors.push({ row: n, message: 'This is a sample row. Replace it with a real entry.' });
    let out; try { out = R.cleanEntry(row); } catch (e) { return errors.push({ row: n, message: e.message }); }
    const list = Object.values(out.errors); if (list.length) return errors.push({ row: n, message: list.join('; ') });
    const k = R.sameKey(out.set); if (seen.has(k)) return errors.push({ row: n, message: `Same student, year, semester and fee item as row ${seen.get(k)}` });
    seen.set(k, n); good.push({ n, set: out.set });
  });
  const [missing, exist] = good.length ? await Promise.all([unknown(req.colid, good.map(g => g.set.regno)), twins(req.colid, good.map(g => g.set))]) : [new Set(), new Set()];
  const ready = good.filter(g => {
    if (missing.has(g.set.regno)) { errors.push({ row: g.n, message: `No student has reg no ${g.set.regno}` }); return false; }
    if (exist.has(R.sameKey(g.set))) { errors.push({ row: g.n, message: 'This student already has this fee item for the same year and semester' }); return false; }
    return true;
  });
  errors.sort((a, b) => a.row - b.row);
  const amount = money(ready.reduce((t, g) => t + g.set.amount, 0));
  if (req.body.save !== true) return res.json({ success: true, ready: ready.length, amount, errors });
  if (!ready.length) throw fail('No row can be saved', 400, { rows: errors });
  const names = await R.programNames(req.colid), rows = await Ledger.insertMany(ready.map(g => complete(g.set, req, names)));
  await Log.insertMany(rows.map(r => log(req, r, 'Uploaded', screen, [{ field: 'amount', from: '', to: r.amount }])));
  res.json({ success: true, inserted: rows.length, amount, errors });
}));
router.post('/ledger/concession', run(async (req, res) => {
  await need(req, 'adjust');
  const items = req.body.items, remarks = text(req.body.remarks);
  if (!Array.isArray(items) || !items.length) throw fail('Change at least one concession');
  if (items.length > 200) throw fail('Adjust up to 200 entries at a time');
  if (remarks.length < 5 || remarks.length > 500) throw fail('Give a reason of at least 5 characters', 400, { errors: { remarks: 'Give a reason of at least 5 characters' } });
  const rows = await Ledger.find({ _id: { $in: items.map(i => oid(i?.id)) }, colid: req.colid }), byId = new Map(rows.map(r => [String(r._id), r])), errors = {}, work = [];
  for (const it of items) {
    const row = byId.get(it.id), v = it.concession === '' || it.concession === null ? NaN : Number(it.concession);
    if (!row) { errors[it.id] = 'This entry no longer exists'; continue; }
    if (!Number.isFinite(v) || v < 0) errors[it.id] = 'Enter 0 or more';
    else if (Math.abs(v * 100 - Math.round(v * 100)) > 1e-6) errors[it.id] = 'Use at most 2 decimals';
    else if (money(v + money(row.paid)) > money(row.amount)) errors[it.id] = `The most possible is ${money(Math.max(0, money(row.amount) - money(row.paid)))}`;
    else if (!same(row, it.was)) errors[it.id] = 'Changed by someone else. Refresh and try again.';
    else if (money(v) !== money(row.concession)) work.push([row, money(v)]);
  }
  if (Object.keys(errors).length) throw fail('Some concessions need correcting', 400, { errors });
  if (!work.length) throw fail('Change at least one concession');
  const saved = [], failed = [];
  for (const [row, concession] of work) {
    const balance = money(money(row.amount) - money(row.paid) - concession);
    const entry = { action: 'Concession Adjusted', user: req.actor.email, remarks, date: new Date(), oldconcession: money(row.concession), newconcession: concession, oldbalance: money(row.balance), newbalance: balance, fromstatus: row.status, tostatus: 'Added' };
    const next = await Ledger.findOneAndUpdate({ _id: row._id, colid: req.colid, ...unchanged(row) }, { $set: { concession, balance, status: 'Added', comments: remarks }, $push: { approvalhistory: entry } }, { new: true }).lean();
    if (!next) { failed.push(String(row._id)); continue; }
    saved.push(next);
    await Log.create(log(req, row, 'Concession adjusted', 'adjust', [{ field: 'concession', from: money(row.concession), to: concession }, { field: 'balance', from: money(row.balance), to: balance }], remarks));
  }
  res.json({ success: true, saved: saved.length, failed });
}));
router.get('/ledger/log', run(async (req, res) => {
  const q = { colid: req.colid }; if (req.query.id) q.ledgerid = String(oid(text(req.query.id)));
  res.json({ log: await Log.find(q).sort({ createdAt: -1 }).limit(300).lean() });
}));

/* ---------- pending fees: ledger balances and fees not in the ledger ---------- */
router.get('/pending/options', run(async (req, res) => res.json(await Pending.options(req.colid))));
router.get('/pending/values', run(async (req, res) => res.json({ values: await Pending.values(req.colid, text(req.query.field), req.query.search) })));
router.post('/pending', run(async (req, res) => res.json(await Pending.report(req.colid, req.body))));

/* ---------- ledger and fee configuration reports ---------- */
router.post('/run/:kind', run(async (req, res) => res.json(await R.run(req.params.kind, req.colid, req.body, req.actor))));

module.exports = router;
module.exports.can = can;

// Payroll dashboard 2, mounted at /api/v2/payroll-dashboard-2. colid and the user always come from the login token.
// Structures, assignments, monthly salary rows and bank accounts are the same records as the existing HR pages, so the
// salary slip and salary register also show what is processed here. The employee ledger and NEFT files are its own.
const router = require('express').Router(), mongoose = require('mongoose'), jwt = require('jsonwebtoken');
const User = require('../Models/user'), Structure = require('../Models/hrstructure'), Part = require('../Models/hrstructuresal'), Assigned = require('../Models/hrsalstructure'), HrSalary = require('../Models/hrsalary');
const StaffBank = require('../Models/userbankaccountds'), DebitBank = require('../Models/institutionbankaccountds'), InsDetails = require('../Models/insdetails');
const { Slip, Ledger, Neft, Format, Log } = require('../Models/payrolldashboardds');
const { canOpen } = require('../services/crm2PageAccess'), increments = require('../services/hrAppraisalIncrement');
const R = require('../services/payrollRules'), T = require('../services/payrollTax'), S = require('../services/payrollStatutory'), PT = require('../services/professionalTax'), { Entry, Declaration, Person } = require('../Models/payrolltaxds');
const { text, key, round, sum } = R, { applicable } = require('../services/employeeRecord');
const PAGE = '/payroll-dashboard-2', STAFF = { role: { $not: /^student$/i } }, MODES = ['NEFT', 'Bank transfer', 'RTGS', 'IMPS', 'UPI', 'Cheque', 'Cash'];
const exact = v => new RegExp(`^${text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
const fail = (message, status = 400, extra) => Object.assign(Error(message), { status, extra });
const oid = v => { if (!mongoose.isValidObjectId(v) || typeof v === 'object') throw fail('Invalid record'); return String(v); };
const list = (v, f = oid, what = 'employees') => { if (!Array.isArray(v) || !v.length) throw fail(`Select at least one of the ${what}`); if (v.length > 2000) throw fail('Select at most 2,000 at a time'); return [...new Set(v.map(f))]; };
const rowsOf = v => { if (!Array.isArray(v) || !v.length) throw fail('There are no rows to upload'); if (v.length > 2000) throw fail('Upload at most 2,000 rows at a time'); return v.map((r, i) => ({ ...(r && typeof r === 'object' ? r : {}), rowNumber: Number(r?.rowNumber) || i + 2 })); };
const period = v => { const p = R.periodOf(v); if (!p) throw fail('Choose the month and year'); return p; };
const checked = r => { if (Object.keys(r.errors).length) throw fail(Object.values(r.errors)[0], 400, { errors: r.errors }); return r.value; };
const map = (rows, f) => new Map(rows.map(r => [f(r), r]));
const record = (a, action, detail, p = '') => Log.create({ colid: a.colid, action, detail: text(detail).slice(0, 500), period: p, user: a.email, name: a.name });

router.use(async (req, res, next) => {
  try {
    let id; try { id = jwt.verify(text(req.get('authorization')).replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET); } catch { return res.status(401).json({ message: 'Please log in again' }); }
    const a = id.user && Number(id.colid) ? await User.findOne({ colid: Number(id.colid), email: exact(id.user) }).select('colid name email role').lean() : null;
    if (!a || /^student$/i.test(a.role)) return res.status(403).json({ message: 'Staff login required' });
    if (!await canOpen(a, [PAGE])) return res.status(403).json({ message: 'You do not have access to Payroll dashboard 2. Ask your administrator to allow it in Menu access.' });
    req.actor = a; res.set('Cache-Control', 'no-store'); return next();
  } catch (e) { console.error('Payroll dashboard 2', e); return res.status(500).json({ message: 'Something went wrong. Please try again.' }); }
});
const run = fn => async (req, res) => {
  try { const out = await fn(req, req.actor); if (req.method === 'POST' && /^\/(process|freeze|upload|ledger)\//.test(req.path)) await attendance.sync(req.actor).catch(e => console.error('Attendance deductions', e)); res.json(out); } catch (e) {
    const status = e.status || (e.code === 11000 ? 409 : ['ValidationError', 'CastError'].includes(e.name) ? 400 : 500);
    if (status === 500) console.error('Payroll dashboard 2', e);
    res.status(status).json({ message: status === 500 ? 'Something went wrong. Please try again.' : e.code === 11000 ? 'This record already exists' : e.message, ...e.extra });
  }
};

/* ---------- shared reads ---------- */
const STAFF_FIELDS = 'name email department designation role phone status excluded joiningdate payrollapplicable gender';
const person = u => ({ empid: key(u.email), id: String(u._id), employee: text(u.name), email: text(u.email), department: text(u.department), designation: text(u.designation), role: text(u.role), mobile: text(u.phone), gender: text(u.gender), joined: R.dayOf(u.joiningdate), active: Number(u.status) !== 0 && !/^yes$/i.test(text(u.excluded)), applicable: applicable(u), decided: /^(yes|no)$/i.test(text(u.payrollapplicable)) });
const staff = async a => (await User.find({ colid: a.colid, ...STAFF }).select(STAFF_FIELDS).sort({ name: 1 }).lean()).filter(u => text(u.email)).map(person);
// Payroll works only with employees marked Applicable for payroll. Salaries already processed, payments and ledgers stay open for everybody.
const payable = async a => (await staff(a)).filter(u => u.applicable), NOT_PAYABLE = 'This employee is not marked Applicable for payroll. Change it in Manage employees.';
const pick = async (a, empid) => { const u = (await staff(a)).find(x => x.empid === key(empid)); if (!u) throw fail('Employee not found', 404); if (!u.applicable) throw fail(NOT_PAYABLE, 409); return u; };
async function assignments(a, empids) {
  const q = { colid: a.colid, appraisalReplacedBy: { $exists: false } }; if (empids?.length === 1) q.empid = exact(empids[0]);
  const by = new Map(); for (const r of await Assigned.find(q).lean()) { const k = key(r.empid); if (!by.has(k)) by.set(k, []); by.get(k).push(r); } return by;
}
// Employer contributions are saved beside the pay rows, so that older salary pages never pay them.
const shares = (list, pay) => { const basic = pay.find(c => R.isBasic(c.item))?.amount || 0; return (Array.isArray(list) ? list : []).map(c => { const percent = Number(c.percent) > 0 ? Number(c.percent) : 0; return { item: text(c.item), type: 'Employer', amount: percent ? round(basic * percent / 100) : round(c.amount), group: text(c.group) || 'Employer contributions', percent }; }); };
const payRows = list => list.filter(c => c.type !== 'Employer'), shareRows = list => list.filter(c => c.type === 'Employer').map(({ item, amount, percent, group }) => ({ item, amount, percent, group })), OWN = 'Own components';
const assignedView = (rows, end) => { const s = R.structureFor(rows || [], end), first = s.rows[0], pay = s.rows.map(R.component); return { structure: text(first?.structure), structureid: text(first?.structureid), effectivedate: s.from || '', later: s.later || '', components: [...pay, ...shares(s.rows.find(r => r.employer?.length)?.employer, pay)] }; };
async function structures(a) {
  const [heads, parts] = await Promise.all([Structure.find({ colid: a.colid }).lean(), Part.find({ colid: a.colid }).lean()]), by = new Map();
  for (const p of parts) { const k = text(p.stuctureid); if (!by.has(k)) by.set(k, []); by.get(k).push(p); }
  return heads.map(h => { const pay = (by.get(String(h._id)) || []).map(R.component), components = [...pay, ...shares(h.employer, pay)]; return { _id: String(h._id), name: text(h.struture), designation: text(h.designation), description: text(h.description), components, ...R.totals(components), ...R.ctcOf(components) }; }).sort((x, y) => x.name.localeCompare(y.name));
}
const FAR = '2100-12-31';
// Finishes or undoes work that was cut off (for example by a restart), so nothing stays locked.
async function tidy(a) {
  const old = new Date(Date.now() - 120000), stuck = await Slip.find({ colid: a.colid, status: 'Processing', claimedat: { $lt: old } }).select('_id').lean();
  for (const s of stuck) { if (await Entry.exists({ colid: a.colid, slipid: s._id, challanid: { $nin: ['', 'reversing'] } })) { await Slip.updateOne({ _id: s._id, status: 'Processing' }, { $set: { status: 'Processed' } }); continue; } await Entry.deleteMany({ colid: a.colid, slipid: s._id }); await Ledger.deleteMany({ colid: a.colid, slipid: s._id }); await HrSalary.deleteMany({ colid: a.colid, payrollslipid: s._id }); await Slip.updateOne({ _id: s._id, status: 'Processing' }, { $set: { status: 'Draft' } }); }
  await Neft.updateMany({ colid: a.colid, status: 'Paying', updatedAt: { $lt: old } }, { $set: { status: 'Open' } });
  const held = await Slip.find({ colid: a.colid, batchid: { $ne: '' }, claimedat: { $lt: old } }).select('batchid').lean(); if (!held.length) return;
  const files = new Set((await Neft.find({ colid: a.colid, status: { $in: ['Open', 'Paying'] } }).select('_id').lean()).map(n => String(n._id)));
  const free = held.filter(s => !files.has(s.batchid)).map(s => s._id); if (free.length) await Slip.updateMany({ colid: a.colid, _id: { $in: free } }, { $set: { batchid: '' } });
}

/* ---------- dashboard ---------- */
router.get('/summary', run(async (req, a) => {
  const p = period(req.query.period), today = R.today(); await tidy(a);
  const [people, assigned, heads, slips, due, batches, months, banks, debit, tax, waiting, settings, year] = await Promise.all([
    staff(a), assignments(a), Structure.countDocuments({ colid: a.colid }), Slip.find({ colid: a.colid, period: p.period }).select('empid status net paid gross deductions department batchid').lean(),
    Ledger.aggregate([{ $match: { colid: a.colid } }, { $group: { _id: null, entries: { $sum: 1 }, balance: { $sum: '$balance' }, overdue: { $sum: { $cond: [{ $lt: ['$duedate', today] }, '$balance', 0] } } } }]),
    Neft.aggregate([{ $match: { colid: a.colid, status: 'Open' } }, { $group: { _id: null, n: { $sum: 1 }, total: { $sum: '$total' } } }]),
    Slip.aggregate([{ $match: { colid: a.colid, status: 'Processed' } }, { $group: { _id: '$period', gross: { $sum: '$gross' }, deductions: { $sum: '$deductions' }, net: { $sum: '$net' }, paid: { $sum: '$paid' }, employees: { $sum: 1 } } }, { $sort: { _id: -1 } }, { $limit: 12 }]),
    StaffBank.distinct('owneruser', { colid: a.colid, status: /^active$/i }), DebitBank.countDocuments({ colid: a.colid, status: /^active$/i }),
    Entry.aggregate([{ $match: { colid: a.colid, challanid: '', total: { $gt: 0 } } }, { $group: { _id: '$kind', due: { $sum: '$total' }, overdue: { $sum: { $cond: [{ $lt: ['$duedate', today] }, '$total', 0] } } } }]), Declaration.countDocuments({ colid: a.colid, taxyear: T.taxYearOf(p.period), status: 'Submitted' }), S.settingsOf(a.colid), Entry.aggregate([{ $match: { colid: a.colid, kind: 'TDS', taxyear: T.taxYearOf(p.period) } }, { $group: { _id: null, total: { $sum: '$share' } } }])
  ]);
  const active = people.filter(u => u.active && u.applicable), undecided = people.filter(u => u.active && !u.decided), done = slips.filter(s => s.status === 'Processed'), withPay = active.filter(u => (assigned.get(u.empid) || []).some(R.live)), bank = new Set(banks.map(key)), depts = new Map();
  for (const s of done) depts.set(s.department || 'No department', round((depts.get(s.department || 'No department') || 0) + s.net));
  return { payrun: await payrun.facts(a), papers: await papers.facts(a, p.period), ledgermap: await LedgerMap.facts(a.colid), freeze: await freeze.facts(a, p.period), tax: { ready: settings.ready, taxyear: T.taxYearOf(p.period), deducted: round(year[0]?.total), pt: PT.isOn(settings) ? (PT.bySlab(settings) ? settings.ptstate : 'Typed amounts') : '', waiting, due: Object.fromEntries(tax.map(t => [t._id, round(t.due)])), overdue: sum(tax, t => t.overdue) }, period: p.period, label: p.label, staff: people.filter(u => u.active).length, undecided: undecided.length, waiting: undecided.filter(u => (assigned.get(u.empid) || []).some(R.live)).length, employees: active.length, assigned: withPay.length, structures: heads, processed: done.length, drafts: slips.filter(s => s.status !== 'Processed').length, gross: sum(done, s => s.gross), deductions: sum(done, s => s.deductions), net: sum(done, s => s.net), paid: sum(done, s => s.paid), nobank: withPay.filter(u => !bank.has(u.empid)).length, debitaccounts: debit, ledger: { entries: due[0]?.entries || 0, balance: round(due[0]?.balance), overdue: round(due[0]?.overdue) }, neft: { open: batches[0]?.n || 0, total: round(batches[0]?.total) }, departments: [...depts].map(([name, net]) => ({ name, net })).sort((x, y) => y.net - x.net), months: months.reverse().map(m => ({ ...m, period: m._id, label: R.periodOf(m._id)?.label })) };
}));
router.get('/log', run(async (req, a) => ({ rows: await Log.find({ colid: a.colid }).sort({ createdAt: -1 }).limit(500).lean() })));

/* ---------- salary structures ---------- */
router.get('/structures', run(async (req, a) => {
  const [rows, assigned, settings] = await Promise.all([structures(a), assignments(a), S.settingsOf(a.colid)]), n = new Map();
  for (const own of assigned.values()) { const v = assignedView(own, FAR); if (v.structureid) n.set(v.structureid, (n.get(v.structureid) || 0) + 1); }
  return { rows: rows.map(s => ({ ...s, ...R.totals(PT.withPt(s.components, settings)), employees: n.get(s._id) || 0 })), groups: R.GROUPS, pt: PT.pickSettings(settings) };
}));
async function writeStructure(a, value, id) {
  const head = { struture: value.name, designation: value.designation, description: value.description, employer: shareRows(value.components) };
  const doc = id ? await Structure.findOneAndUpdate({ _id: id, colid: a.colid }, { $set: head }, { new: true }) : await Structure.create({ ...head, colid: a.colid, name: a.name, user: a.email, type: 'Salary', level: 'Active', status1: 'Active', comments: 'Payroll dashboard 2' });
  if (!doc) throw fail('Salary structure not found', 404);
  const old = (await Part.find({ colid: a.colid, stuctureid: String(doc._id) }).select('_id').lean()).map(p => p._id);
  await Part.insertMany(payRows(value.components).map(c => ({ colid: a.colid, name: a.name, user: a.email, stuctureid: String(doc._id), structure: value.name, component: c.item, amount: c.amount, type: c.type === 'Deduction' ? 'Deduction' : 'Credit', paygroup: c.group, percent: c.percent, level: 'Active', status1: 'Active' })));
  if (old.length) await Part.deleteMany({ _id: { $in: old } });
  return doc;
}
router.post('/structures/save', run(async (req, a) => {
  const id = req.body.id ? oid(req.body.id) : '', all = await structures(a), value = checked(R.cleanStructure(req.body, all.filter(s => s._id !== id).map(s => s.name)));
  const day = R.dayOf(req.body.effectivedate); if (id && req.body.apply && !day) throw fail('Enter the date from which the new amounts apply', 400, { errors: { effectivedate: 'Enter a valid date' } });
  const doc = await writeStructure(a, value, id); let n = 0;
  if (id && req.body.apply) {
    // Everyone on this structure gets the new amounts; a person's own Basic is kept.
    const people = map(await staff(a), u => u.empid);
    for (const [empid, own] of await assignments(a)) { const v = assignedView(own, FAR), u = people.get(empid); if (v.structureid !== id || !u) continue; const before = all.find(s => s._id === id)?.components.find(c => R.isBasic(c.item))?.amount, mine = v.components.find(c => R.isBasic(c.item))?.amount; await assign(a, u, { _id: id, name: value.name }, R.withBasic(value.components, mine !== undefined && mine !== before ? mine : undefined), day); n++; }
  }
  await record(a, id ? 'Structure changed' : 'Structure added', `${value.name}${n ? `, applied to ${n} employees from ${day}` : ''}`);
  return { id: String(doc._id), message: `${value.name} saved${n ? ` and applied to ${n} employee${n === 1 ? '' : 's'}` : ''}` };
}));
router.post('/structures/delete', run(async (req, a) => {
  const id = oid(req.body.id), doc = await Structure.findOne({ _id: id, colid: a.colid }).lean(); if (!doc) throw fail('Salary structure not found', 404);
  const n = [...(await assignments(a)).values()].filter(own => assignedView(own, FAR).structureid === id).length; if (n) throw fail(`${n} employee${n === 1 ? ' has' : 's have'} this structure. Give them another one first.`, 409);
  await Part.deleteMany({ colid: a.colid, stuctureid: id }); await Structure.deleteOne({ _id: id, colid: a.colid }); await record(a, 'Structure deleted', doc.struture); return { message: `${doc.struture} deleted` };
}));
async function checkStructures(raw, a) {
  const rows = rowsOf(raw), names = (await structures(a)).map(s => s.name), by = new Map(), out = [];
  for (const r of rows) { const k = key(r.structure); if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  for (const own of by.values()) {
    const r = R.cleanStructure({ name: own[0].structure, designation: own.map(x => text(x.designation)).find(Boolean), description: own.map(x => text(x.description)).find(Boolean), components: own.map(x => ({ item: x.component, type: x.type, group: x.group, amount: x.amount, percent: x.percent })) }, names), mine = i => Object.entries(r.errors).filter(([k]) => k.startsWith(`${i}.`)).map(([, m]) => m);
    const common = [r.errors.name, r.errors.components].filter(Boolean), bad = Object.keys(r.errors).length > 0;
    own.forEach((x, i) => { const c = r.value.components[i], e = [...common, ...mine(i)]; out.push({ ...x, structure: r.value.name, amount: c?.amount, error: e.length ? e.join('. ') : bad ? 'Another row of this structure has an error' : '', value: r.value }); });
  }
  return out.sort((x, y) => x.rowNumber - y.rowNumber);
}
async function saveStructures(rows, a) { const done = new Set(); for (const r of rows) if (!r.error && !done.has(key(r.structure))) { done.add(key(r.structure)); await writeStructure(a, r.value); } return rows.map(r => ({ rowNumber: r.rowNumber, name: r.structure, item: r.component, status: r.error ? 'Failed' : 'Saved', error: r.error })); }

/* ---------- assign a structure to employees ---------- */
async function assign(a, u, structure, components, day) {
  const now = (await assignments(a, [u.empid])).get(u.empid) || [], keep = R.structureFor(now, FAR).rows, tag = String(new mongoose.Types.ObjectId()), own = String(new mongoose.Types.ObjectId());
  const employer = shareRows(components); await Assigned.insertMany(payRows(components).map(c => ({ name: a.name, user: a.email, colid: a.colid, structure: structure.name, structureid: structure._id, employee: u.employee, empid: u.email, component: c.item, amount: c.amount, type: c.type === 'Deduction' ? 'Deduction' : 'Credit', paygroup: c.group, percent: c.percent, level: 'Active', effectivedate: new Date(`${day}T00:00:00Z`), applieddate: new Date(), assignmentid: tag, employer, status1: 'Active', comments: 'Payroll dashboard 2' })));
  const untagged = keep.filter(r => !text(r.assignmentid)).map(r => r._id); if (untagged.length) await Assigned.updateMany({ _id: { $in: untagged } }, { $set: { assignmentid: own } });
  const old = now.filter(R.live).map(r => r._id); if (old.length) await Assigned.updateMany({ _id: { $in: old } }, { $set: { level: 'Archived' } });
}
router.get('/employees', run(async (req, a) => {
  const [people, assigned, banks, settings, free] = await Promise.all([payable(a), assignments(a), StaffBank.find({ colid: a.colid, status: /^active$/i }).lean(), S.settingsOf(a.colid), Person.distinct('empid', { colid: a.colid, pt: 'No' })]), bank = bankMap(banks), exempt = new Set(free);
  return { rows: people.filter(u => u.active || (assigned.get(u.empid) || []).some(R.live)).map(u => { const v = assignedView(assigned.get(u.empid), FAR); const ptexempt = exempt.has(u.empid); return { ...u, ptexempt, ...v, ...R.totals(PT.withPt(v.components, settings, { gender: u.gender, exempt: ptexempt })), ...R.ctcOf(v.components), bank: bank.get(u.empid) || null }; }) };
}));
const basicOf = (v, structure) => { if (text(v) === '') return undefined; const n = R.num(v); if (!(n > 0 && n <= 99999999)) throw fail('Enter a Basic above 0'); if (!structure.components.some(c => R.isBasic(c.item))) throw fail(`${structure.name} has no Basic component, so a Basic amount cannot be used`); return n; };
router.post('/assign', run(async (req, a) => {
  const s = (await structures(a)).find(x => x._id === oid(req.body.structureid)); if (!s) throw fail('Choose the salary structure', 400, { errors: { structureid: 'Choose the salary structure' } }); if (!s.components.length) throw fail('This structure has no components');
  const day = R.dayOf(req.body.effectivedate); if (!day) throw fail('Enter a valid effective date', 400, { errors: { effectivedate: 'Enter a valid date' } });
  if (!Array.isArray(req.body.employees) || !req.body.employees.length) throw fail('Select at least one employee'); if (req.body.employees.length > 2000) throw fail('Select at most 2,000 employees');
  const people = map(await staff(a), u => u.empid), jobs = new Map();
  for (const e of req.body.employees) { const u = people.get(key(e?.empid)); if (!u) throw fail('An employee was not found'); if (!u.applicable) throw fail(`${u.employee} is not marked Applicable for payroll. Change it in Manage employees.`); const components = R.withBasic(s.components, basicOf(e.basic, s)); if (R.totals(components).net < 0) throw fail(`${u.employee}: the deductions are more than the earnings`); jobs.set(u.empid, [u, components]); }
  for (const [u, components] of jobs.values()) await assign(a, u, s, components, day);
  await record(a, 'Structure assigned', `${s.name} to ${jobs.size} employees from ${day}`); return { message: `${s.name} assigned to ${jobs.size} employee${jobs.size === 1 ? '' : 's'}` };
}));
// Changes one person's own amounts; the structure itself stays as it is.
router.post('/assign/components', run(async (req, a) => {
  const u = await pick(a, req.body.empid), v = assignedView((await assignments(a, [u.empid])).get(u.empid), FAR);
  const r = R.cleanComponents(req.body.components), day = R.dayOf(req.body.effectivedate); if (!day) r.errors.effectivedate = 'Enter a valid date'; checked({ value: r.components, errors: r.errors });
  await assign(a, u, { _id: v.structureid, name: v.structure || OWN }, r.components, day); await record(a, 'Employee salary changed', `${u.employee} from ${day}`); return { message: `Salary of ${u.employee} saved` };
}));
// Gives components straight to many employees. "add" changes only these components; "replace" makes them the whole salary.
router.post('/assign/many', run(async (req, a) => {
  const ids = list(req.body.empids, key), replace = req.body.mode === 'replace', r = R.cleanItems(req.body.components), day = R.dayOf(req.body.effectivedate); if (!['add', 'replace'].includes(req.body.mode)) r.errors.mode = 'Choose how to give the components'; if (!day) r.errors.effectivedate = 'Enter a valid date'; const items = checked({ value: r.out, errors: r.errors });
  const [people, assigned] = await Promise.all([staff(a), assignments(a)]), who = map(people, u => u.empid), skipped = [], jobs = [];
  for (const id of ids) {
    const u = who.get(id); if (!u) { skipped.push(`${id}: employee not found`); continue; } if (!u.applicable) { skipped.push(`${u.employee}: not marked Applicable for payroll`); continue; }
    const v = assignedView(assigned.get(id), FAR), c = R.cleanComponents(replace ? items : R.mergeComponents(v.components, items)), bad = Object.values(c.errors)[0]; if (bad) { skipped.push(`${u.employee}: ${bad}`); continue; } jobs.push([u, replace ? { _id: '', name: OWN } : { _id: v.structureid, name: v.structure || OWN }, c.components]);
  }
  if (!jobs.length) throw fail(skipped[0] || 'Nobody was changed', 409, { skipped }); for (const [u, s, components] of jobs) await assign(a, u, s, components, day);
  await record(a, 'Components assigned', `${items.map(c => c.item).join(', ')} to ${jobs.length} employees from ${day}`); return { message: `Components given to ${jobs.length} employee${jobs.length === 1 ? '' : 's'}`, skipped };
}));
async function checkComponents(raw, a) {
  const [people, assigned] = await Promise.all([staff(a), assignments(a)]), who = map(people, u => u.empid), by = new Map(), out = []; for (const r of rowsOf(raw)) { const k = key(r.email); if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  for (const [k, own] of by) {
    const u = who.get(k), r = R.cleanItems(own.map(x => ({ item: x.component, type: x.type, group: x.group, amount: x.amount, percent: x.percent }))), v = assignedView(assigned.get(k), FAR), day = R.dayOf(own[0].effectivedate), common = [];
    if (/@example\.com$/i.test(k)) common.push('This is the sample row'); else if (!u) common.push('No employee has this email'); else if (!u.applicable) common.push('Not marked Applicable for payroll'); if (r.errors.components) common.push(r.errors.components);
    const mine = own.map((x, i) => { const e = Object.entries(r.errors).filter(([f]) => f.startsWith(`${i}.`)).map(([, m]) => m), d = R.dayOf(x.effectivedate); if (!d) e.push('Enter a valid effective date'); else if (day && d !== day) e.push('Use one effective date for this employee'); return e; });
    let whole; if (!common.length && !mine.some(e => e.length)) { whole = R.cleanComponents(R.mergeComponents(v.components, r.out)); common.push(...Object.values(whole.errors).slice(0, 1)); } const bad = common.length > 0 || mine.some(e => e.length);
    own.forEach((x, i) => { const e = [...common, ...mine[i]]; out.push({ ...x, employee: u?.employee || '', type: r.out[i]?.type === 'Employer' ? 'Employer contribution' : r.out[i]?.type || text(x.type), effectivedate: R.dayOf(x.effectivedate) || text(x.effectivedate), net: whole?.totals.net ?? '', error: e.length ? e.join('. ') : bad ? 'Another row of this employee has an error' : '', value: { u, s: { _id: v.structureid, name: v.structure || OWN }, components: whole?.components, day } }); });
  }
  return out.sort((x, y) => x.rowNumber - y.rowNumber);
}
async function saveComponents(rows, a) { const done = new Set(); for (const r of rows) if (!r.error && !done.has(r.value.u.empid)) { done.add(r.value.u.empid); await assign(a, r.value.u, r.value.s, r.value.components, r.value.day); } if (done.size) await record(a, 'Components uploaded', `${done.size} employees`); return rows.map(r => ({ rowNumber: r.rowNumber, name: r.employee || r.email, item: r.component, status: r.error ? 'Failed' : 'Saved', error: r.error })); }
router.post('/assign/remove', run(async (req, a) => {
  const ids = new Set(list(req.body.empids, key)), rows = [...(await assignments(a))].filter(([k]) => ids.has(k)).flatMap(([, own]) => own.filter(R.live)); if (!rows.length) throw fail('These employees have no salary structure');
  await Assigned.updateMany({ colid: a.colid, _id: { $in: rows.map(r => r._id) } }, { $set: { level: 'Archived' } }); const n = new Set(rows.map(r => key(r.empid))).size; await record(a, 'Structure removed', `${n} employees`); return { message: `Salary structure removed from ${n} employee${n === 1 ? '' : 's'}` };
}));
async function checkAssign(raw, a) {
  const all = await structures(a), people = map(await staff(a), u => u.empid), seen = new Map();
  return rowsOf(raw).map(r => {
    const e = [], u = people.get(key(r.email)), s = all.find(x => key(x.name) === key(r.structure)), day = R.dayOf(r.effectivedate); let components = [];
    if (/@example\.com$/i.test(text(r.email))) e.push('This is the sample row'); else if (!u) e.push('No employee has this email'); else if (!u.applicable) e.push('Not marked Applicable for payroll'); else if (seen.has(u.empid)) e.push(`Same employee as row ${seen.get(u.empid)}`); else seen.set(u.empid, r.rowNumber);
    if (!s) e.push('Salary structure not found'); if (!day) e.push('Enter a valid effective date');
    if (s) try { components = R.withBasic(s.components, basicOf(r.basic, s)); if (R.totals(components).net < 0) e.push('The deductions are more than the earnings'); } catch (x) { e.push(x.message); }
    return { ...r, employee: u?.employee || '', effectivedate: day || text(r.effectivedate), net: R.totals(components).net, error: e.join('. '), value: { u, s, components, day } };
  });
}
async function saveAssign(rows, a) { const out = []; for (const r of rows) { if (!r.error) await assign(a, r.value.u, r.value.s, r.value.components, r.value.day); out.push({ rowNumber: r.rowNumber, name: r.employee, item: r.structure, status: r.error ? 'Failed' : 'Saved', error: r.error }); } return out; }

/* ---------- monthly salary ---------- */
// Frozen months refuse every change here. The password screens are in payrollFreeze.js.
const freeze = require('./payrollFreeze')(router, { run, fail, oid, checked, period, map, record, rowsOf, tidy, monthRows: (...x) => monthRows(...x), saveDraft: (...x) => saveDraft(...x), variableErrors: (...x) => variableErrors(...x) });
const variableErrors = (rows, fixed, settings) => { const v = R.cleanVariable(rows, fixed); v.list.forEach((l, i) => { const m = T.variableProblem(l.item, l.type, settings, fixed); if (m) v.errors[`${i}.item`] = v.errors[`${i}.item`] || m; }); return v; };
// Salaries processed before CTC was kept show the PF and ESI share that was saved with them.
const slipShares = s => (s.ctc === undefined || s.ctc === null ? T.employerOf([], null, s.detail) : s.employer), slipCtc = s => s.ctc ?? R.monthCtc(s.gross, s.lines.find(l => l.kind === 'Loss of pay')?.amount, slipShares(s));
async function monthRows(a, p, only) {
  const [people, assigned, slips, foreign, ctx] = await Promise.all([
    staff(a), assignments(a, only), Slip.find({ colid: a.colid, period: p.period }).lean(),
    HrSalary.distinct('empid', { colid: a.colid, month: { $in: p.months.map(m => exact(m)) }, year: { $in: p.years }, payrollslipid: { $exists: false }, structure: { $ne: 'HR Expense' }, resignationsettlementid: { $exists: false } }), S.contexts(a.colid, p.period, only)
  ]), own = map(slips, s => key(s.empid)), other = new Set(foreign.map(key));
  return people.filter(u => (!only || only.includes(u.empid)) && ((own.has(u.empid) && (u.applicable || own.get(u.empid).status !== 'Draft')) || (u.active && u.applicable && (assigned.get(u.empid) || []).length))).map(u => {
    const s = own.get(u.empid), v = assignedView(assigned.get(u.empid), p.end), base = { empid: u.empid, employee: u.employee, department: u.department, designation: u.designation, joined: u.joined, slipid: s ? String(s._id) : '' };
    if (s && s.status !== 'Draft') return { ...base, employee: s.employee || u.employee, department: s.department, designation: s.designation, structure: s.structure, fixed: s.lines.filter(l => l.kind === 'Fixed'), variable: s.variable, unpaiddays: s.unpaiddays, days: s.days, ...R.compute(s.lines.filter(l => l.kind === 'Fixed'), { variable: s.variable, unpaiddays: s.unpaiddays, days: s.days, statutory: s.lines.filter(l => l.kind === 'Statutory') }), employer: slipShares(s), ctc: slipCtc(s), ...(s.adjustments?.length ? { lines: s.lines, gross: s.gross, deductions: s.deductions, net: s.net, adjusted: true } : {}), detail: s.detail || null, status: s.status, paid: s.paid, duedate: s.duedate, paydate: s.paydate, batchid: s.batchid, problem: '' };
    const variable = s?.variable || [], unpaiddays = s?.unpaiddays || 0, mine = ctx.of(u.empid), fixed = T.withoutAuto(v.components, ctx.settings), c = T.compute(fixed, { variable, unpaiddays, p }, mine), bad = variableErrors(variable, fixed, ctx.settings).errors;
    const problem = !v.components.length ? (v.later ? `The salary structure starts on ${v.later}` : 'No salary structure for this month') : other.has(u.empid) ? 'Salary for this month was already generated on another HR page' : u.joined && u.joined > p.end ? `Joined on ${u.joined}` : Object.keys(bad).length ? `Variable salary: ${Object.values(bad)[0]}` : !(c.net > 0) ? 'The net salary must be more than zero' : '';
    return { ...base, structure: v.structure, structureid: v.structureid, fixed, replaced: v.components.filter(x => !fixed.includes(x)).map(x => x.item), variable, unpaiddays, days: p.days, ...c, status: 'Draft', paid: 0, duedate: '', paydate: '', batchid: '', problem, ctx: mine };
  });
}
router.get('/process', run(async (req, a) => { const p = period(req.query.period); await tidy(a); await increments.activateDue(a.colid); return { ...p, frozen: !!await freeze.frozenIn(a.colid, p.period), rows: (await monthRows(a, p)).map(({ ctx, ...r }) => r), ...(s => ({ auto: T.auto(s), pt: PT.pickSettings(s) }))(await S.settingsOf(a.colid)), items: await variableItems(a), groups: R.GROUPS }; }));
const USUAL = [['Overtime', 'Earning'], ['Bonus', 'Earning'], ['Incentive', 'Earning'], ['Arrears', 'Earning'], ['Exam duty', 'Earning'], ['Travel reimbursement', 'Earning'], ['TDS', 'Deduction'], [PT.ITEM, 'Deduction'], ['Advance recovery', 'Deduction'], ['Loan recovery', 'Deduction'], ['Fine', 'Deduction']];
async function variableItems(a) { const used = await Slip.aggregate([{ $match: { colid: a.colid } }, { $unwind: '$variable' }, { $group: { _id: { item: '$variable.item', type: '$variable.type', group: '$variable.group' } } }, { $limit: 200 }]), m = new Map(USUAL.map(([item, type]) => [key(item), { item, type, group: R.groupOf(item, type === 'Deduction') }])); used.forEach(u => m.set(key(u._id.item), u._id)); return [...m.values()].sort((x, y) => x.item.localeCompare(y.item)); }
async function saveDraft(a, p, row, variable, unpaiddays) {
  try { await Slip.updateOne({ colid: a.colid, empid: row.empid, period: p.period, status: 'Draft' }, { $set: { variable, unpaiddays, days: p.days, employee: row.employee, department: row.department, designation: row.designation, month: p.month, year: p.year, user: a.email } }, { upsert: true }); } catch (e) { if (e.code === 11000) throw fail(`The salary of ${row.employee} is already processed for ${p.label}`, 409); throw e; }
}
router.post('/process/draft', run(async (req, a) => {
  const p = period(req.body.period); await freeze.ensureOpen(a, p); const [row] = await monthRows(a, p, [key(req.body.empid)]); if (!row) throw fail('Employee not found', 404); if (row.status !== 'Draft') throw fail('This salary is already processed. Reverse it to make changes.', 409);
  const v = variableErrors(req.body.variable, row.fixed, row.ctx.settings), days = R.unpaidOf(req.body.unpaiddays, p.days); if (days === null) v.errors.unpaiddays = `Enter 0 to ${p.days}, in full or half days`; checked({ value: 1, errors: v.errors });
  const c = T.compute(row.fixed, { variable: v.list, unpaiddays: days, p }, row.ctx); if (!(c.net > 0)) throw fail('The net salary must be more than zero', 400, { errors: { variable: 'The deductions are more than the earnings' } });
  await saveDraft(a, p, row, v.list, days); return { message: `Saved for ${row.employee}` };
}));
// The popup shows the TDS, PF and ESI again while variable salary is typed. Nothing is saved.
router.post('/process/preview', run(async (req, a) => {
  const p = period(req.body.period), [row] = await monthRows(a, p, [key(req.body.empid)]); if (!row || row.status !== 'Draft') throw fail('This salary is already processed', 409);
  const good = (Array.isArray(req.body.variable) ? req.body.variable : []).filter(v => !Object.keys(R.cleanVariable([v]).errors).length), v = R.cleanVariable(good), days = R.unpaidOf(req.body.unpaiddays, p.days) || 0, { gross, deductions, net, lossofpay, statutory, detail, employer, ctc } = T.compute(row.fixed, { variable: v.list, unpaiddays: days, p }, row.ctx); return { gross, deductions, net, lossofpay, statutory, detail, employer, ctc };
}));
// One item, or the unpaid days, for many employees at once. Each employee can have a different value; 0 removes it.
router.post('/process/many', run(async (req, a) => {
  const p = period(req.body.period), days = req.body.kind === 'days', values = Array.isArray(req.body.values) ? req.body.values : [], errors = {}; if (!values.length) throw fail('Select at least one of the employees'); if (values.length > 2000) throw fail('Select at most 2,000 at a time'); await freeze.ensureOpen(a, p);
  const head = days ? null : R.cleanVariable([{ ...req.body.line, amount: 1 }]); if (head) for (const [k, m] of Object.entries(head.errors)) errors[k.replace('0.', '')] = m;
  const want = new Map(); for (const v of values) { const id = key(v?.empid), n = days ? R.unpaidOf(v?.value, p.days) : R.num(v?.value); if (!id) throw fail('Invalid record'); if (days ? n === null || text(v?.value) === '' : !(n >= 0 && n <= 99999999)) errors[`v.${id}`] = days ? `Enter 0 to ${p.days}, in full or half days` : 'Enter an amount of 0 or more'; want.set(id, n); }
  checked({ value: 1, errors }); const one = head?.list[0], rows = await monthRows(a, p, want.size === 1 ? [...want.keys()] : undefined), seen = new Set(rows.map(r => r.empid)), skipped = [...want.keys()].filter(id => !seen.has(id)).map(id => `${id}: not in this month's salary`); let n = 0;
  for (const row of rows.filter(r => want.has(r.empid))) {
    if (row.status !== 'Draft') { skipped.push(`${row.employee}: already processed`); continue; }
    const value = want.get(row.empid), rest = days ? row.variable : row.variable.filter(x => key(x.item) !== key(one.item)); if (!days && !value && rest.length === row.variable.length) { skipped.push(`${row.employee}: has no ${one.item} to remove`); continue; }
    const v = variableErrors(days || !value ? rest : [...rest, { ...one, amount: value }], row.fixed, row.ctx.settings), off = days ? value : row.unpaiddays, c = T.compute(row.fixed, { variable: v.list, unpaiddays: off, p }, row.ctx);
    if (Object.keys(v.errors).length || !(c.net > 0)) { skipped.push(`${row.employee}: ${Object.values(v.errors)[0] || 'the net salary would be zero or less'}`); continue; }
    await saveDraft(a, p, row, v.list, off); n++;
  }
  if (!n) throw fail(skipped[0] || 'Nobody was changed', 409, { skipped }); await record(a, days ? 'Leave without pay entered' : `${one.type} entered`, `${days ? 'Unpaid days' : one.item} for ${n} employees`, p.period);
  return { message: `${days ? 'Leave without pay' : one.item} saved for ${n} employee${n === 1 ? '' : 's'}`, skipped };
}));
// Removes unpaid days and variable items that were entered for the month. Processed salaries are left alone.
router.post('/process/remove', run(async (req, a) => {
  const p = period(req.body.period), list = Array.isArray(req.body.entries) ? req.body.entries : [], want = new Map(), skipped = []; if (!list.length) throw fail('Select at least one entry'); if (list.length > 5000) throw fail('Select at most 5,000 at a time'); await freeze.ensureOpen(a, p);
  for (const x of list) { const id = key(x?.empid), days = x?.kind === 'days', item = key(x?.item); if (!id || (!days && !item)) throw fail('Invalid record'); if (!want.has(id)) want.set(id, { days: false, items: new Set() }); if (days) want.get(id).days = true; else want.get(id).items.add(item); }
  let n = 0; for (const s of await Slip.find({ colid: a.colid, period: p.period, empid: { $in: [...want.keys()] } }).select('empid employee status variable unpaiddays').lean()) {
    const w = want.get(key(s.empid)); if (s.status !== 'Draft') { skipped.push(`${s.employee}: already processed`); continue; } const keep = (s.variable || []).filter(v => !w.items.has(key(v.item))), gone = (s.variable || []).length - keep.length + (w.days && s.unpaiddays > 0 ? 1 : 0); if (!gone) continue;
    const ok = await Slip.updateOne({ _id: s._id, status: 'Draft' }, { $set: { variable: keep, ...(w.days ? { unpaiddays: 0 } : {}), user: a.email } }); if (ok.matchedCount) n += gone; else skipped.push(`${s.employee}: already processed`);
  }
  if (!n) throw fail(skipped[0] || 'These entries are already removed. Refresh the list.', 409, { skipped }); await record(a, 'Monthly entries removed', `${n} entries`, p.period); return { message: `${n} entr${n === 1 ? 'y' : 'ies'} removed`, skipped };
}));
async function checkVariable(raw, a, body) {
  const p = period(body.period); await freeze.ensureOpen(a, p); const rows = map(await monthRows(a, p), r => r.empid), plan = new Map();
  const out = rowsOf(raw).map(r => {
    const e = [], row = rows.get(key(r.email)); if (/@example\.com$/i.test(text(r.email))) e.push('This is the sample row'); else if (!row) e.push('No employee with a salary structure has this email'); else if (row.status !== 'Draft') e.push(`Already processed for ${p.label}`);
    const unpaid = /^unpaid days$/i.test(text(r.item)), days = unpaid ? R.unpaidOf(r.amount, p.days) : 0, v = unpaid ? { list: [], errors: days === null ? { d: `Unpaid days: enter 0 to ${p.days}, in full or half days` } : {} } : variableErrors([r], row?.fixed || [], row?.ctx.settings); e.push(...Object.values(v.errors));
    if (row && !e.length) { if (!plan.has(row.empid)) plan.set(row.empid, { row, items: new Map(row.variable.map(x => [key(x.item), x])), days: row.unpaiddays, seen: new Set() }); const t = plan.get(row.empid), k = unpaid ? 'unpaid days' : key(r.item); if (t.seen.has(k)) e.push('The same item is in an earlier row for this employee'); else { t.seen.add(k); if (unpaid) t.days = days; else t.items.set(k, v.list[0]); } }
    return { ...r, employee: row?.employee || '', empid: row?.empid || '', type: unpaid ? 'Days' : v.list[0]?.type || text(r.type), error: e.join('. ') };
  });
  for (const t of plan.values()) if (!(T.compute(t.row.fixed, { variable: [...t.items.values()], unpaiddays: t.days, p }, t.row.ctx).net > 0)) out.filter(r => r.empid === t.row.empid && !r.error).forEach(r => { r.error = 'The net salary would be zero or less'; });
  return Object.assign(out, { plan, p });
}
async function saveVariable(rows, a) { for (const [id, t] of rows.plan) if (rows.some(r => r.empid === id && !r.error)) await saveDraft(a, rows.p, t.row, [...t.items.values()], t.days); return rows.map(r => ({ rowNumber: r.rowNumber, name: r.employee || r.email, item: r.item, status: r.error ? 'Failed' : 'Saved', error: r.error })); }

function statutoryEntries(d, p, unpaid, settings) {
  const out = [], add = (kind, wages, share, employer, detail) => out.push({ kind, wages, share, employer, total: round(share + employer), detail, duedate: T.depositDue(kind, p.period, settings) }); if (!d) return out;
  if (d.tds) add('TDS', d.tds.wages, d.tds.amount, 0, { regime: d.tds.regime, manual: d.tds.manual, nopan: d.tds.nopan, year: d.tds.year.total, deducted: d.tds.deducted });
  if (d.pf) add('PF', d.pf.wages, d.pf.employee, d.pf.employer, { ...d.pf, ncp: unpaid }); if (d.esi) add('ESI', d.esi.wages, d.esi.employee, d.esi.employer, d.esi); if (d.pt) add('PT', d.pt.wages, d.pt.amount, 0, d.pt); return out;
}
router.post('/process/run', run(async (req, a) => {
  const p = period(req.body.period), ids = new Set(list(req.body.empids, key)), duedate = R.dayOf(req.body.duedate); if (!duedate || duedate < p.start) throw fail('Enter a due date on or after the first day of the month', 400, { errors: { duedate: 'Enter a due date on or after the first day of the month' } });
  await freeze.ensureOpen(a, p); await tidy(a); await increments.activateDue(a.colid); const rows = (await monthRows(a, p)).filter(r => ids.has(r.empid)), failed = [], date = R.today(); let n = 0, net = 0;
  for (const row of rows) {
    if (row.status !== 'Draft') { failed.push({ employee: row.employee, reason: 'Already processed' }); continue; } if (row.problem) { failed.push({ employee: row.employee, reason: row.problem }); continue; }
    let s;
    // Only one request can move a salary out of Draft, so it can never be added to the ledger twice.
    try { s = await Slip.findOneAndUpdate({ colid: a.colid, empid: row.empid, period: p.period, status: 'Draft' }, { $set: { status: 'Processing', claimedat: new Date(), month: p.month, year: p.year } }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean(); } catch (e) { if (e.code === 11000) { failed.push({ employee: row.employee, reason: 'Already processed' }); continue; } throw e; }
    try {
      const c = T.compute(row.fixed, { variable: s.variable || [], unpaiddays: s.unpaiddays || 0, p }, row.ctx); if (!(c.net > 0) || Object.keys(variableErrors(s.variable || [], row.fixed, row.ctx.settings).errors).length) throw fail('The variable salary was changed. Check it and process again.');
      const who = { colid: a.colid, employee: row.employee, department: row.department, designation: row.designation };
      await Ledger.deleteMany({ colid: a.colid, slipid: s._id }); await HrSalary.deleteMany({ colid: a.colid, payrollslipid: s._id });
      await Ledger.insertMany(c.lines.map(l => ({ ...who, empid: row.empid, date, item: l.item, group: l.group, type: l.type, amount: R.signed(l), balance: R.signed(l), duedate, source: 'Salary', period: p.period, slipid: s._id, remarks: l.remarks, user: a.email })));
      await HrSalary.insertMany(c.lines.map(l => ({ colid: a.colid, name: a.name, user: a.email, year: p.year, month: p.month, duedate: new Date(`${duedate}T00:00:00Z`), structure: row.structure, structureid: row.structureid, employee: row.employee, empid: row.empid, component: l.item, amount: R.signed(l), type: l.type === 'Deduction' ? 'Deduction' : 'Credit', level: 'Active', paystatus: 'Pending', status1: 'Payroll dashboard 2', payrollslipid: s._id })));
      // The TDS, PF, ESI and professional tax ledgers: one row for each, with the share of the institution.
      await Entry.deleteMany({ colid: a.colid, slipid: s._id }); const entries = statutoryEntries(c.detail, p, s.unpaiddays || 0, row.ctx.settings); if (entries.length) await Entry.insertMany(entries.map(e => ({ ...who, empid: row.empid, period: p.period, taxyear: T.taxYearOf(p.period), slipid: s._id, date, user: a.email, ...e })));
      const done = await Slip.updateOne({ _id: s._id, status: 'Processing' }, { $set: { ...who, status: 'Processed', structure: row.structure, structureid: row.structureid, days: p.days, duedate, lines: c.lines, detail: c.detail, gross: c.gross, deductions: c.deductions, net: c.net, employer: c.employer, ctc: c.ctc, paid: 0, paydate: '', batchid: '', processedby: a.email, processedat: new Date() } }); if (!done.modifiedCount) throw Error('Salary was changed by another request'); n++; net = round(net + c.net);
    } catch (e) {
      await Entry.deleteMany({ colid: a.colid, slipid: s._id }); await Ledger.deleteMany({ colid: a.colid, slipid: s._id }); await HrSalary.deleteMany({ colid: a.colid, payrollslipid: s._id }); await Slip.updateOne({ _id: s._id, status: 'Processing' }, { $set: { status: 'Draft' } }); if (!e.status) console.error('Payroll dashboard 2', e); failed.push({ employee: row.employee, reason: e.status ? e.message : 'Could not be saved. Try again.' });
    }
  }
  if (!rows.length) throw fail('None of these employees has a salary structure'); if (n) await record(a, 'Salary processed', `${n} employees, net ${net.toFixed(2)}, due ${duedate}`, p.period);
  return { processed: n, net, failed, message: `Salary processed for ${n} employee${n === 1 ? '' : 's'}` };
}));
router.post('/process/reverse', run(async (req, a) => {
  const ids = list(req.body.slipids, oid, 'salaries'), reason = text(req.body.reason).slice(0, 300); if (reason.length < 5) throw fail('Enter the reason (at least 5 letters)', 400, { errors: { reason: 'Enter the reason (at least 5 letters)' } }); let n = 0, p = ''; const failed = [];
  for (const m of await Slip.distinct('period', { colid: a.colid, _id: { $in: ids } })) await freeze.ensureOpen(a, period(m));
  for (const id of ids) {
    const s = await Slip.findOneAndUpdate({ _id: id, colid: a.colid, status: 'Processed', paid: 0, batchid: '', payrunid: { $in: ['', null] } }, { $set: { status: 'Processing', claimedat: new Date() } }).lean();
    if (!s) { const now = await Slip.findOne({ _id: id, colid: a.colid }).lean(); failed.push({ employee: now?.employee || 'Unknown', reason: !now ? 'Not found' : now.batchid ? 'It is in an open NEFT file. Cancel the file first.' : now.paid > 0 || now.payrunid ? 'It is already paid' : 'It is not processed' }); continue; }
    if (await HrSalary.exists({ colid: a.colid, payrollslipid: s._id, paystatus: 'Settlement transferred' })) { await Slip.updateOne({ _id: s._id }, { $set: { status: 'Processed' } }); failed.push({ employee: s.employee, reason: 'It is part of a final settlement' }); continue; }
    // TDS, PF or ESI that is already deposited cannot be taken back.
    const mine = { colid: a.colid, slipid: s._id }, held = await Entry.updateMany({ ...mine, challanid: '' }, { $set: { challanid: 'reversing' } }); if (held.matchedCount < await Entry.countDocuments(mine)) { await Entry.updateMany({ ...mine, challanid: 'reversing' }, { $set: { challanid: '' } }); await Slip.updateOne({ _id: s._id }, { $set: { status: 'Processed' } }); failed.push({ employee: s.employee, reason: 'Its TDS, PF or ESI is already deposited. Cancel the challan first.' }); continue; }
    await Entry.deleteMany(mine);
    await Ledger.deleteMany({ colid: a.colid, slipid: s._id }); await HrSalary.deleteMany({ colid: a.colid, payrollslipid: s._id }); await Slip.updateOne({ _id: s._id }, { $set: { status: 'Draft', detail: null, lines: [], adjustments: [], employer: [], gross: 0, deductions: 0, net: 0 }, $unset: { ctc: 1 } }); n++; p = s.period;
  }
  if (!n) throw fail(failed[0].reason, 409, { failed }); await record(a, 'Salary reversed', `${n} employees. Reason: ${reason}`, p); return { message: `Reversed for ${n} employee${n === 1 ? '' : 's'}`, failed };
}));
router.get('/sheet', run(async (req, a) => {
  const p = period(req.query.period); await tidy(a); const [slips, banks, ins, users] = await Promise.all([Slip.find({ colid: a.colid, period: p.period, status: 'Processed' }).sort({ employee: 1 }).lean(), StaffBank.find({ colid: a.colid, status: /^active$/i }).lean(), InsDetails.findOne({ colid: a.colid }).select('institutionname address logolink').lean(), staff(a)]), bank = bankMap(banks), who = map(users, u => u.empid);
  return { ...p, frozen: !!await freeze.frozenIn(a.colid, p.period), institution: ins || {}, rows: slips.map(s => ({ ...s, _id: String(s._id), employer: slipShares(s), ctc: slipCtc(s), balance: round(s.net - s.paid), email: who.get(s.empid)?.email || s.empid, bank: bank.get(s.empid) || null })) };
}));

/* ---------- payments ---------- */
async function settle(a, entries, { amount, date, mode, reference, batchid = '' }) {
  const r = R.allocate(entries, amount); if (r.error) throw fail(r.error); const done = [];
  for (const { entry: e, amount: part } of r.parts) {
    const balance = round(e.balance - part), ok = await Ledger.updateOne({ _id: e._id, colid: a.colid, balance: e.balance }, { $set: { balance, paid: round(e.paid + part), paydate: date, mode, reference }, $push: { payments: { date, amount: part, mode, reference, batchid, user: a.email } } });
    if (!ok.modifiedCount) { for (const d of done) await Ledger.updateOne({ _id: d._id }, { $set: { balance: d.balance, paid: d.paid, paydate: d.paydate, mode: d.mode, reference: d.reference, payments: d.payments } }); throw fail('This ledger was changed by someone else. Refresh and try again.', 409); }
    done.push(e);
  }
  for (const id of new Set(entries.map(e => String(e.slipid || '')).filter(Boolean))) {
    const own = await Ledger.find({ colid: a.colid, slipid: id }).select('paid balance').lean(), paid = sum(own, e => e.paid), left = sum(own, e => e.balance);
    await Slip.updateOne({ _id: id, colid: a.colid }, { $set: { paid, paydate: date } }); if (left === 0) await HrSalary.updateMany({ colid: a.colid, payrollslipid: id, paystatus: 'Pending' }, { $set: { paystatus: 'Paid' } });
  }
  return r.pay;
}
function paymentOf(b) {
  const e = {}, v = { date: R.dayOf(b.date), mode: MODES.find(m => m === text(b.mode)), reference: text(b.reference).slice(0, 60) };
  if (!v.date) e.date = 'Enter the payment date'; else if (v.date > R.today()) e.date = 'The payment date cannot be in the future'; if (!v.mode) e.mode = 'Choose the payment mode'; else if (v.mode !== 'Cash' && !v.reference) e.reference = 'Enter the reference or UTR number'; return checked({ value: v, errors: e });
}
router.post('/ledger/pay', run(async (req, a) => {
  const pay = paymentOf(req.body), entries = await Ledger.find({ colid: a.colid, ...(req.body.slipids ? { slipid: { $in: list(req.body.slipids, oid, 'salaries') } } : { _id: { $in: list(req.body.ids, oid, 'entries') } }) }).lean(), by = new Map(); if (!entries.length) throw fail('These entries were not found', 404); if (entries.some(e => e.source === 'Attendance')) throw fail('An attendance deduction is taken from the salary when the month is processed. It cannot be paid on its own.', 409);
  for (const e of entries) { if (!by.has(e.empid)) by.set(e.empid, []); by.get(e.empid).push(e); } const own = text(req.body.amount) !== ''; if (own && by.size > 1) throw fail('An amount can be entered for one employee at a time');
  const failed = []; let n = 0, total = 0;
  for (const rows of by.values()) {
    const slips = [...new Set(rows.map(e => String(e.slipid || '')).filter(Boolean))], held = [];
    try {
      if (slips.length && await HrSalary.exists({ colid: a.colid, payrollslipid: { $in: slips }, paystatus: 'Settlement transferred' })) throw fail('This salary is part of a final settlement');
      for (const id of slips) { if (!(await Slip.updateOne({ _id: id, colid: a.colid, status: 'Processed', batchid: '' }, { $set: { batchid: 'paying', claimedat: new Date() } })).modifiedCount) throw fail('This salary is in an open NEFT file. Mark that file as paid, or cancel it.', 409); held.push(id); }
      total = round(total + await settle(a, await Ledger.find({ _id: { $in: rows.map(e => e._id) } }).lean(), { ...pay, amount: own ? req.body.amount : undefined })); n++;
    } catch (e) { if (!e.status) throw e; failed.push({ employee: rows[0].employee, reason: e.message }); } finally { if (held.length) await Slip.updateMany({ _id: { $in: held }, batchid: 'paying' }, { $set: { batchid: '' } }); }
  }
  if (!n) throw fail(failed[0].reason, 409, { failed, ...(own ? { errors: { amount: failed[0].reason } } : {}) }); await record(a, 'Payment recorded', `${n} employees, ${total.toFixed(2)}, ${pay.mode} ${pay.reference}`); return { message: `Payment recorded for ${n} employee${n === 1 ? '' : 's'}`, failed };
}));

/* ---------- employee ledger ---------- */
router.get('/ledger', run(async (req, a) => {
  const q = { colid: a.colid }, from = R.dayOf(req.query.from), to = R.dayOf(req.query.to), empid = key(req.query.empid); if (empid) q.empid = empid; if (from || to) q.date = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) }; if (from && to && from > to) throw fail('The from date is after the to date');
  const limit = 15000, [rows, total, people, ins] = await Promise.all([Ledger.find(q).sort({ date: -1, _id: -1 }).limit(limit).lean(), Ledger.countDocuments(q), ledgerPeople(a), InsDetails.findOne({ colid: a.colid }).select('institutionname address logolink').lean()]);
  return { rows: rows.map(({ payments, ...r }) => ({ ...r, _id: String(r._id), slipid: r.slipid ? String(r.slipid) : '', payments })), total, limit, today: R.today(), institution: ins || {}, employees: people.map(({ empid: e, employee, department, designation }) => ({ empid: e, employee, department, designation })), groups: R.GROUPS, modes: MODES };
}));
// People for new entries: applicable for payroll, or already with entries, such as a last recovery.
async function ledgerPeople(a) { const [people, used] = await Promise.all([staff(a), Ledger.distinct('empid', { colid: a.colid })]), had = new Set(used); return people.filter(u => u.applicable || had.has(u.empid)); }
const sameEntry = (a, u, v) => ({ colid: a.colid, empid: u.empid, date: v.date, item: exact(v.item), amount: R.signed(v), source: 'Manual' });
const entryDoc = (a, u, v) => ({ colid: a.colid, empid: u.empid, employee: u.employee, department: u.department, designation: u.designation, ...v, amount: R.signed(v), balance: R.signed(v), paid: 0, source: 'Manual', user: a.email });
router.post('/ledger/save', run(async (req, a) => {
  const id = req.body.id ? oid(req.body.id) : '', r = R.cleanEntry(req.body), u = (await ledgerPeople(a)).find(x => x.empid === key(req.body.empid)); if (!u) r.errors.empid = 'Choose the employee'; const v = checked(r);
  if (await Ledger.exists({ ...sameEntry(a, u, v), ...(id ? { _id: { $ne: id } } : {}) })) throw fail('This employee already has the same item, date and amount', 409, { errors: { item: 'The same entry already exists' } });
  if (id) { const ok = await Ledger.updateOne({ _id: id, colid: a.colid, source: 'Manual', paid: 0, 'payments.0': { $exists: false } }, { $set: entryDoc(a, u, v) }); if (!ok.matchedCount) throw fail('Salary entries and entries with a payment cannot be edited', 409); } else await Ledger.create(entryDoc(a, u, v));
  await record(a, id ? 'Ledger entry changed' : 'Ledger entry added', `${u.employee}: ${v.item} ${R.signed(v).toFixed(2)}`); return { message: 'Ledger entry saved' };
}));
router.post('/ledger/delete', run(async (req, a) => {
  const reason = text(req.body.reason).slice(0, 300); if (reason.length < 5) throw fail('Enter the reason (at least 5 letters)', 400, { errors: { reason: 'Enter the reason (at least 5 letters)' } });
  const e = await Ledger.findOneAndDelete({ _id: oid(req.body.id), colid: a.colid, source: 'Manual', paid: 0, 'payments.0': { $exists: false } }).lean(); if (!e) throw fail('Salary entries and entries with a payment cannot be deleted. Reverse the salary instead.', 409);
  await record(a, 'Ledger entry deleted', `${e.employee}: ${e.item} ${e.amount.toFixed(2)}. Reason: ${reason}`); return { message: 'Ledger entry deleted' };
}));
async function checkLedger(raw, a) {
  const people = map(await ledgerPeople(a), u => u.empid), seen = new Map(), out = [];
  for (const r of rowsOf(raw)) {
    const c = R.cleanEntry(r), e = Object.values(c.errors), u = people.get(key(r.email)); if (/@example\.com$/i.test(text(r.email))) e.unshift('This is the sample row'); else if (!u) e.unshift('No employee applicable for payroll has this email');
    if (!e.length) { const k = [u.empid, c.value.date, key(c.value.item), R.signed(c.value)].join('|'); if (seen.has(k)) e.push(`Same as row ${seen.get(k)}`); else { seen.set(k, r.rowNumber); if (await Ledger.exists(sameEntry(a, u, c.value))) e.push('This entry already exists'); } }
    out.push({ ...r, ...c.value, amount: c.value.amount, employee: u?.employee || '', error: e.join('. '), u, value: c.value });
  }
  return out;
}
async function saveLedger(rows, a) { const good = rows.filter(r => !r.error); if (good.length) { await Ledger.insertMany(good.map(r => entryDoc(a, r.u, r.value))); await record(a, 'Ledger entries uploaded', `${good.length} entries`); } return rows.map(r => ({ rowNumber: r.rowNumber, name: r.employee || r.email, item: r.item, status: r.error ? 'Failed' : 'Saved', error: r.error })); }

/* ---------- bank accounts, layouts and NEFT files ---------- */
function bankMap(rows) { const m = new Map(), rank = b => `${/^yes$/i.test(text(b.isdefault)) ? 1 : 0}${String(b._id)}`; for (const b of rows) { const k = key(b.owneruser), now = m.get(k); if (!now || rank(b) > rank(now)) m.set(k, b); } for (const [k, b] of m) { const c = R.cleanAccount({ ...b, accountholdername: b.accountholdername || b.ownername || 'x' }); m.set(k, { accountnumber: c.value.accountnumber, ifsccode: c.value.ifsccode, accountholdername: text(b.accountholdername || b.ownername), bankname: c.value.bankname, branchname: c.value.branchname, problem: Object.values(c.errors)[0] || '' }); } return m; }
async function saveBank(a, u, v, same) {
  const other = await StaffBank.findOne({ colid: a.colid, accountnumber: v.accountnumber, status: /^active$/i, owneruser: { $not: exact(u.email) } }).lean(); if (other && !same) throw fail(`${other.ownername || other.owneruser} already has this account number`, 409, { code: 'SAME_ACCOUNT', errors: { accountnumber: `Already used for ${other.ownername || other.owneruser}` } });
  await StaffBank.updateMany({ colid: a.colid, owneruser: exact(u.email) }, { $set: { isdefault: 'No' } });
  await StaffBank.findOneAndUpdate({ colid: a.colid, owneruser: exact(u.email), accountnumber: v.accountnumber }, { $set: { ...v, isdefault: 'Yes', status: 'Active', updatedby: a.email, updatedbyname: a.name }, $setOnInsert: { ownername: u.employee, ownerrole: u.role, department: u.department, createdby: a.email, createdbyname: a.name } }, { upsert: false }) || await StaffBank.create({ colid: a.colid, owneruser: u.email, ownername: u.employee, ownerrole: u.role, department: u.department, ...v, isdefault: 'Yes', status: 'Active', createdby: a.email, createdbyname: a.name });
}
router.post('/bank/save', run(async (req, a) => { const u = (await staff(a)).find(x => x.empid === key(req.body.empid)); if (!u) throw fail('Employee not found', 404); const v = checked(R.cleanAccount(req.body)); await saveBank(a, u, v, req.body.confirmsame === true); await record(a, 'Bank account saved', `${u.employee}, account ending ${v.accountnumber.slice(-4)}`); return { message: `Bank account of ${u.employee} saved` }; }));
async function checkBanks(raw, a) {
  const people = map(await staff(a), u => u.empid), used = await StaffBank.find({ colid: a.colid, status: /^active$/i }).select('owneruser ownername accountnumber').lean(), mail = new Map(), acc = new Map();
  return rowsOf(raw).map(r => { const c = R.cleanAccount(r), e = Object.values(c.errors), u = people.get(key(r.email)), n = c.value.accountnumber; if (/@example\.com$/i.test(text(r.email))) e.unshift('This is the sample row'); else if (!u) e.unshift('No employee has this email');
    if (u && !e.length) { if (mail.has(u.empid)) e.push(`Same employee as row ${mail.get(u.empid)}`); else if (acc.has(n)) e.push(`Same account number as row ${acc.get(n)}`); const o = used.find(b => text(b.accountnumber) === n && key(b.owneruser) !== u.empid); if (o) e.push(`${o.ownername || o.owneruser} already has this account number`); mail.set(u.empid, r.rowNumber); acc.set(n, r.rowNumber); }
    return { ...r, ...c.value, employee: u?.employee || '', error: e.join('. '), u, value: c.value }; });
}
async function saveBanks(rows, a) { const out = []; for (const r of rows) { let error = r.error; if (!error) try { await saveBank(a, r.u, r.value); } catch (e) { if (!e.status) throw e; error = e.message; } out.push({ rowNumber: r.rowNumber, name: r.employee || r.email, item: r.bankname, status: error ? 'Failed' : 'Saved', error }); } return out; }
const formats = async a => [...R.PRESETS.map(p => ({ ...p, preset: true })), ...(await Format.find({ colid: a.colid }).sort({ name: 1 }).lean()).map(({ _id, colid, namekey, user, createdAt, updatedAt, __v, ...f }) => ({ ...f, key: String(_id), preset: false }))];
router.get('/banks', run(async (req, a) => { const [debit, all, ins] = await Promise.all([DebitBank.find({ colid: a.colid, status: /^active$/i }).sort({ bank: 1 }).lean(), formats(a), InsDetails.findOne({ colid: a.colid }).select('institutionname address logolink').lean()]); return { institution: ins || {}, debit: debit.map(d => ({ _id: String(d._id), bank: text(d.bank), branch: text(d.branch), accountnumber: text(d.accountnumber), ifsccode: text(d.ifsccode).toUpperCase(), accountholdername: text(d.accountholdername || d.institution) })), formats: all, fields: R.FIELDS, dateformats: R.DATEFORMATS, modes: MODES, today: R.today() }; }));
router.post('/debit/save', run(async (req, a) => {
  const v = checked(R.cleanAccount(req.body)), ins = await InsDetails.findOne({ colid: a.colid }).select('institutionname').lean(); if (await DebitBank.exists({ colid: a.colid, accountnumber: v.accountnumber })) throw fail('This account is already in the list of institution bank accounts', 409, { errors: { accountnumber: 'This account is already added' } });
  const d = await DebitBank.create({ colid: a.colid, institution: text(ins?.institutionname) || v.accountholdername, accountnumber: v.accountnumber, ifsccode: v.ifsccode, accountholdername: v.accountholdername, bank: v.bankname, branch: v.branchname, status: 'Active', user: a.email }); await record(a, 'Institution account added', `${v.bankname}, ending ${v.accountnumber.slice(-4)}`); return { id: String(d._id), message: 'Institution bank account added' };
}));
router.post('/formats/save', run(async (req, a) => { const id = req.body.id ? oid(req.body.id) : '', others = await Format.find({ colid: a.colid, ...(id ? { _id: { $ne: id } } : {}) }).select('name').lean(), v = checked(R.cleanFormat(req.body, others.map(f => f.name))), doc = { ...v, namekey: key(v.name), colid: a.colid, user: a.email }, f = id ? await Format.findOneAndUpdate({ _id: id, colid: a.colid }, { $set: doc }, { new: true }) : await Format.create(doc); if (!f) throw fail('Bank layout not found', 404); await record(a, 'Bank layout saved', v.name); return { id: String(f._id), message: `${v.name} saved` }; }));
router.post('/formats/delete', run(async (req, a) => { const f = await Format.findOneAndDelete({ _id: oid(req.body.id), colid: a.colid }); if (!f) throw fail('Bank layout not found', 404); await record(a, 'Bank layout deleted', f.name); return { message: `${f.name} deleted` }; }));

router.get('/neft', run(async (req, a) => { await tidy(a); return { rows: (await Neft.find({ colid: a.colid }).sort({ createdAt: -1 }).limit(300).lean()).map(n => ({ ...n, _id: String(n._id), label: R.periodOf(n.period)?.label })) }; }));
router.post('/neft/create', run(async (req, a) => {
  await tidy(a); const p = period(req.body.period), ids = list(req.body.slipids, oid, 'salaries'), e = {}, format = (await formats(a)).find(f => f.key === text(req.body.formatkey)), debit = mongoose.isValidObjectId(req.body.debitid) ? await DebitBank.findOne({ _id: String(req.body.debitid), colid: a.colid, status: /^active$/i }).lean() : null, valuedate = R.dayOf(req.body.valuedate), narration = text(req.body.narration).slice(0, 60) || `Salary ${p.month} ${p.year}`;
  if (!format) e.formatkey = 'Choose the bank'; if (!debit) e.debitid = 'Choose the account to pay from'; if (!valuedate) e.valuedate = 'Enter the payment date'; else if (valuedate < R.today()) e.valuedate = 'The payment date cannot be in the past'; checked({ errors: e });
  const debitCheck = R.cleanAccount({ ...debit, accountholdername: debit.accountholdername || debit.institution, bankname: debit.bank || 'x' }); if (Object.keys(debitCheck.errors).length) throw fail(`Account to pay from: ${Object.values(debitCheck.errors)[0]}`, 400, { errors: { debitid: Object.values(debitCheck.errors)[0] } });
  const [slips, bank, people] = [await Slip.find({ colid: a.colid, _id: { $in: ids }, period: p.period, status: 'Processed' }).sort({ employee: 1 }).lean(), bankMap(await StaffBank.find({ colid: a.colid, status: /^active$/i }).lean()), map(await staff(a), u => u.empid)], accounts = new Map();
  if (slips.length !== ids.length) throw fail('Some of these salaries are not processed for this month. Refresh the page.', 409);
  for (const s of slips) { const b = bank.get(s.empid); if (!b || b.problem) throw fail(`${s.employee}: ${b ? b.problem : 'no bank account'}`, 409); if (s.batchid) throw fail(`${s.employee} is already in an open NEFT file`, 409); if (!(round(s.net - s.paid) > 0)) throw fail(`${s.employee} is already paid`, 409); const o = accounts.get(b.accountnumber); if (o && req.body.confirmsame !== true) throw fail(`${o} and ${s.employee} have the same account number`, 409, { code: 'SAME_ACCOUNT' }); accounts.set(b.accountnumber, s.employee); }
  if (await HrSalary.exists({ colid: a.colid, payrollslipid: { $in: ids }, paystatus: 'Settlement transferred' })) throw fail('One of these salaries is part of a final settlement', 409);
  const _id = new mongoose.Types.ObjectId(), mine = String(_id), release = () => Slip.updateMany({ colid: a.colid, batchid: mine }, { $set: { batchid: '' } });
  try {
    for (const s of slips) if (!(await Slip.updateOne({ _id: s._id, batchid: '', status: 'Processed', paid: s.paid }, { $set: { batchid: mine, claimedat: new Date() } })).modifiedCount) throw fail(`${s.employee} was changed by someone else. Refresh and try again.`, 409);
    for (let i = 0; i < 5; i++) {
      const last = await Neft.countDocuments({ colid: a.colid, period: p.period }), batchno = `SAL${p.period.replace('-', '')}-${String(last + 1 + i).padStart(2, '0')}`;
      const rows = slips.map((s, j) => { const b = bank.get(s.empid), u = people.get(s.empid); return { slipid: String(s._id), empid: s.empid, employee: s.employee, department: s.department, designation: s.designation, holder: b.accountholdername || s.employee, accountnumber: b.accountnumber, ifsc: b.ifsccode, bankname: b.bankname, branch: b.branchname, email: u?.email || '', mobile: text(u?.mobile).replace(/\D/g, '').slice(-10), amount: round(s.net - s.paid), same: b.ifsccode.slice(0, 4) === debitCheck.value.ifsccode.slice(0, 4), reference: `${batchno}-${String(j + 1).padStart(3, '0')}`, status: 'Open' }; });
      try { const doc = await Neft.create({ _id, colid: a.colid, batchno, period: p.period, format, debit: debitCheck.value, valuedate, narration, rows, total: sum(rows, r => r.amount), user: a.email }); await record(a, 'NEFT file created', `${batchno}, ${rows.length} employees, ${doc.total.toFixed(2)}`, p.period); return { id: mine, message: `${batchno} created for ${rows.length} employee${rows.length === 1 ? '' : 's'}`, batch: { ...doc.toObject(), _id: mine } }; } catch (x) { if (x.code !== 11000) throw x; }
    }
    throw fail('Could not create a file number. Try again.', 409);
  } catch (x) { await release(); throw x; }
}));
router.get('/neft/:id/file', run(async (req, a) => { const n = await Neft.findOne({ _id: oid(req.params.id), colid: a.colid }).lean(); if (!n) throw fail('NEFT file not found', 404); if (n.status === 'Cancelled') throw fail('This file is cancelled', 409); return R.bankFile(n); }));
router.post('/neft/pay', run(async (req, a) => {
  const id = oid(req.body.id), pay = paymentOf({ ...req.body, mode: 'NEFT' }), returned = new Set((Array.isArray(req.body.returned) ? req.body.returned : []).map(oid)), n = await Neft.findOneAndUpdate({ _id: id, colid: a.colid, status: 'Open' }, { $set: { status: 'Paying' } }, { new: true }).lean(); if (!n) throw fail('This file is not open. Refresh the page.', 409);
  const rows = n.rows.map(r => ({ ...r })); let paid = 0;
  try {
    if (rows.filter(r => r.status !== 'Paid').every(r => returned.has(r.slipid)) && !rows.some(r => r.status === 'Paid')) throw fail('Every payment is marked as returned. Cancel the file instead.');
    for (const r of rows) {
      if (r.status === 'Paid') { paid++; continue; } if (returned.has(r.slipid)) { r.status = 'Returned'; continue; }
      const own = await Ledger.find({ colid: a.colid, slipid: r.slipid }).lean(); if (!own.some(x => x.payments.some(y => y.batchid === id))) await settle(a, own, { ...pay, amount: r.amount, batchid: id });
      r.status = 'Paid'; paid++; await Neft.updateOne({ _id: id }, { $set: { rows } });
    }
  } catch (e) { await Neft.updateOne({ _id: id }, { $set: { status: 'Open', rows: rows.map(r => (r.status === 'Returned' ? { ...r, status: 'Open' } : r)) } }); throw e; }
  await Neft.updateOne({ _id: id }, { $set: { status: 'Paid', rows, reference: pay.reference, paydate: pay.date } }); await Slip.updateMany({ colid: a.colid, batchid: id }, { $set: { batchid: '' } }); await record(a, 'NEFT file paid', `${n.batchno}, ${paid} employees, UTR ${pay.reference}`, n.period); return { message: `${n.batchno} marked as paid for ${paid} employee${paid === 1 ? '' : 's'}` };
}));
router.post('/neft/cancel', run(async (req, a) => {
  const id = oid(req.body.id), reason = text(req.body.reason).slice(0, 300); if (reason.length < 5) throw fail('Enter the reason (at least 5 letters)', 400, { errors: { reason: 'Enter the reason (at least 5 letters)' } });
  const n = await Neft.findOneAndUpdate({ _id: id, colid: a.colid, status: 'Open', 'rows.status': { $ne: 'Paid' } }, { $set: { status: 'Cancelled', reason } }).lean(); if (!n) throw fail('Only an open file with no payments can be cancelled', 409); await Slip.updateMany({ colid: a.colid, batchid: id }, { $set: { batchid: '' } }); await record(a, 'NEFT file cancelled', `${n.batchno}. Reason: ${reason}`, n.period); return { message: `${n.batchno} cancelled` };
}));

/* ---------- salary items to accounting ledgers ---------- */
router.get('/ledger-map', run((req, a) => LedgerMap.list(a.colid)));
router.post('/ledger-map/save', run(async (req, a) => { const r = await LedgerMap.save(a, req.body); await record(a, 'Ledger mapping changed', r.message); return r; }));
router.post('/ledger-map/account', run(async (req, a) => { const account = await require('../services/ledgerAccount').addAccount(a, req.body, 'Added from Payroll dashboard 2'); await record(a, 'Ledger added', `${account.code} ${account.name}`); return { account }; }));
/* ---------- Excel uploads: every row is checked again when it is saved ---------- */
const taxUploads = require('./payrollTaxAdmin')(router, { run, fail, oid, checked, period, map, record, staff, rowsOf, assignments, assignedView, tidy });
const peopleUploads = require('./payrollEmployees')(router, { run, fail, oid, checked, list, rowsOf, map, record, assignments, bankMap, saveBank, STAFF, exact });
// Two short templates for the variable upload: leave without pay in days, and deductions only.
const unpaidRows = (raw, a, body) => checkVariable(rowsOf(raw).map(r => ({ ...r, item: 'Unpaid days', amount: r.days })), a, body), deductionRows = (raw, a, body) => checkVariable(rowsOf(raw).map(r => ({ ...r, type: 'Deduction' })), a, body);
const LedgerMap = require('../services/payrollLedgerMap');
const payrun = require('./payrollRun')(router, { run, fail, oid, checked, list, period, map, record, rowsOf, staff, tidy, settle, slipShares, slipCtc, frozenIn: freeze.frozenIn, MODES });
// HR Attendance dashboard new sends unpaid days and the late fine of a month from here.
const attendance = require('./payrollAttendance')({ fail, period, map, record, tidy, ensureOpen: (...x) => freeze.ensureOpen(...x), monthRows, saveDraft, variableErrors });
const papers = require('./payrollPapers')(router, { run, fail, oid, checked, list, period, map, record, staff });
const UPLOADS = { ledgermap: [(raw, a) => LedgerMap.checkRows(rowsOf(raw), a), async (rows, a) => { const out = await LedgerMap.saveRows(rows, a), n = out.filter(r => r.status === 'Saved').length; if (n) await record(a, 'Ledger mapping uploaded', `${n} salary items`); return out; }], ...payrun.uploads, ...taxUploads, ...peopleUploads, ...freeze.uploads, components: [checkComponents, saveComponents], unpaid: [unpaidRows, saveVariable], deductions: [deductionRows, saveVariable], structures: [checkStructures, saveStructures], assign: [checkAssign, saveAssign], variable: [checkVariable, saveVariable], banks: [checkBanks, saveBanks], ledger: [checkLedger, saveLedger] };
for (const [name, [check, save]] of Object.entries(UPLOADS)) {
  router.post(`/upload/${name}/check`, run(async (req, a) => ({ rows: (await check(req.body.rows, a, req.body)).map(({ value, u, ...r }) => r) })));
  router.post(`/upload/${name}`, run(async (req, a) => ({ results: await save(await check(req.body.rows, a, req.body), a) })));
}
// The Recruitment dashboard gives a new employee a salary structure in the same way as Assign to employees.
router.salary = { structures, assign };
router.attendance = attendance;
module.exports = router;

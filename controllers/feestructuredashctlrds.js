// Fees dashboard admin API (/api/v2/fee-structure-dashboard). colid scoped; needs menu access to /fees-dashboard-admin
// (All and Sysadmin always). Fee category, fee item and quota come from the Fee configuration new masters.
const router = require('express').Router();
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const Program = require('../Models/mprograms');
const Fees = require('../Models/fees');
const Ledger = require('../Models/ledgerstud');
const SemesterMaster = require('../Models/semestermasterds');
const { Master, Semester } = require('../Models/feeconfigurationnewds');
const { FeeStructure, FeeStructureAssignment: Assign } = require('../Models/feestructureds');
const S = require('../services/feesDashboard');
const Make = require('../services/ledgerFromStructure');
const Advanced = require('../services/feeStructureAdvanced');
const Dropdowns = require('../services/feeDropdowns');

const PAGE = '/fees-dashboard-admin';
const { fail, text, keyOf } = S;
const oid = v => { if (typeof v !== 'string' || !mongoose.isValidObjectId(v)) throw fail('Select a valid record'); return new mongoose.Types.ObjectId(v); };
const ids = (list, label = 'records') => {
  if (!Array.isArray(list) || !list.length) throw fail(`Select ${label}`);
  if (list.length > 2000) throw fail(`Select fewer ${label}`);
  return [...new Set(list.map(String))].map(oid);
};
const exactRx = v => new RegExp(`^${text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');

const run = fn => async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  try { await fn(req, res, next); } catch (e) {
    const status = e.status || (e.code === 11000 ? 409 : e.name === 'ValidationError' ? 400 : 500);
    res.status(status).json({ success: false, message: e.code === 11000 ? 'This entry already exists' : e.message });
  }
};
router.use(run(async (req, res, next) => {
  let actor;
  try {
    const identity = jwt.verify(String(req.get('authorization') || req.query.token || req.body?.token || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
    if (identity.purpose) throw Error();
    actor = await require('../services/linkedInstitutionSession').actor(identity);
    if (!actor || !Number(actor.colid)) throw Error();
  } catch { throw fail('Please log in again', 401); }
  if (!/^(sysadmin|all)$/i.test(actor.role)) {
    const excluded = await require('../Models/userPageExclusion').findOne({ colid: actor.colid, userid: actor._id, role: actor.role }).lean();
    const allowed = !excluded?.denied?.includes(PAGE) && (await require('../Models/menuaccessds').exists({ colid: actor.colid, role: actor.role, path: PAGE, access: 'Allow' }) || await require('../services/additionalAccess').hasPage(actor, PAGE));
    if (!allowed) throw fail('You do not have access to Fees dashboard admin. Ask an admin to grant /fees-dashboard-admin in Menu access.', 403);
  }
  req.actor = actor; req.colid = Number(actor.colid);
  next();
}));
router.use('/reports', require('./feesReports'));
// QR payments at the counter, and any counter receipt with the institution's heading and note.
const counterQr = require('./counterQrPayment');
router.use('/qr', counterQr.staff);
router.use('/credit', require('./creditLedger'));
router.use('/desk', require('./feesDesk'));
router.use('/awards', require('./feeAwards'));
router.use('/admission-fees', require('./admissionFees').staff);
router.use('/advanced', require('./feeStructureAdvanced'));
router.use('/dropdowns', require('./feeDropdowns'));
router.use('/ledger-mapping', require('./feeLedgerMapping'));
// Advanced fee collection asks for the accounting entries of the receipt it just made.
router.post('/accounts/post', counterQr.run(async (req, res) => res.json(await require('../services/feeAutoPost').postReceipt({ ...req.actor, colid: req.colid }, req.body?.transactionid))));
router.get('/receipt/:transactionid', counterQr.run(async (req, res) => res.json(await counterQr.receiptOf(req.colid, req.params.transactionid))));

// Masters and programs for the editors.
router.get('/options', run(async (req, res) => {
  const colid = req.colid;
  const [programs, masters, semesters, semesterOptions, categories] = await Promise.all([
    Program.find({ colid }).select('year institution program programcode').sort({ program: 1 }).lean(),
    Master.find({ colid, active: 'Yes' }).select('kind name').sort({ name: 1 }).lean(),
    Semester.find({ colid }).select('academicyear programid programcode semester').lean(),
    SemesterMaster.find({ colid, status: { $ne: 'Inactive' } }).select('semester').lean(), Dropdowns.categoryNames(colid)
  ]);
  const names = kind => masters.filter(m => m.kind === kind).map(m => m.name);
  res.json({
    years: [...new Set(programs.map(p => p.year).filter(Boolean))].sort().reverse(),
    programs, feecategories: names('categories'), feeitems: names('items'), quotas: names('quotas'),
    categories, semesters, semesterOptions: S.sortSemesters(semesterOptions.map(r => r.semester))
  });
}));

// Totals for the dashboard boxes.
router.get('/summary', run(async (req, res) => {
  const colid = req.colid, year = text(req.query.academicyear);
  const [structures, active, assignments, programs] = await Promise.all([
    FeeStructure.countDocuments({ colid }), FeeStructure.countDocuments({ colid, active: 'Yes' }),
    Assign.find({ colid, ...(year ? { academicyear: year } : {}) }).select('programcode semester structureid').lean(),
    year ? Program.find({ colid, year }).select('programcode').lean() : []
  ]);
  const assigned = new Set(assignments.map(a => keyOf(a.programcode)));
  const progsem = new Set(assignments.map(a => `${keyOf(a.programcode)}|${a.semester}`));
  // Fees date setup and today's counter collection, for the other two boxes.
  const todayKey = C.todayIndia(), dayStart = new Date(`${todayKey}T00:00:00+05:30`);
  const [dates, tx] = await Promise.all([
    DateSetup.find({ colid, ...(year ? { academicyear: year } : {}) }).lean(),
    require('../Models/counterfee2transactionds').find({ colid, paymode: { $ne: 'Credit ledger' }, paiddate: { $gte: dayStart, $lt: new Date(dayStart.getTime() + 86400000) } }).select('totalpaid').lean()
  ]);
  const views = dates.map(d => dateView(d, todayKey)), dated = new Set(dates.map(d => `${keyOf(d.programcode)}|${d.semester}`));
  res.json({ structures, active, assignments: assignments.length, programs: assigned.size, programsemesters: progsem.size,
    unassignedprograms: year ? programs.filter(p => !assigned.has(keyOf(p.programcode))).length : null,
    dates: { total: dates.length, open: views.filter(v => v.status === 'Open').length, fine: views.filter(v => v.status === 'Fine applies').length, withfines: dates.filter(d => d.fines?.length).length, missing: [...progsem].filter(k => !dated.has(k)).length },
    credit: await require('../services/creditLedger').summary(colid).catch(e => { console.error('Credit summary', e.message); return null; }),
    collection: { today: todayKey, receipts: tx.length, amount: C.money(tx.reduce((t, r) => t + (Number(r.totalpaid) || 0), 0)) } });
}));

router.get('/structures', run(async (req, res) => {
  const [structures, assignments] = await Promise.all([
    FeeStructure.find({ colid: req.colid }).sort({ updatedAt: -1 }).lean(),
    Assign.find({ colid: req.colid }).select('structureid academicyear programcode semester').lean()
  ]);
  res.json({ data: S.structureStats(structures, assignments) });
}));

// Rewrite the fee rows of every assignment of a structure after its items change.
// Keep the approval status, creation date and creator a fee row already has (Fee configuration regulation approves these rows).
const KEEP = ['status', 'classdate', 'name', 'user'];
const upsertRow = row => ({ $set: Object.fromEntries(Object.entries(row).filter(([k]) => !KEEP.includes(k))), $setOnInsert: Object.fromEntries(KEEP.map(k => [k, row[k]])) });

async function resync(colid, structure, actor) {
  const assignments = await Assign.find({ colid, structureid: structure._id }).lean();
  const kept = [];
  for (const a of assignments) {
    const rows = S.feeRows(a, structure, actor);
    if (rows.length) await Fees.bulkWrite(rows.map(row => ({ updateOne: { filter: { feeconfignewkey: row.feeconfignewkey }, update: upsertRow(row), upsert: true } })), { ordered: false });
    const current = await Fees.find({ feeconfignewkey: { $in: rows.map(r => r.feeconfignewkey) } }).select('_id').lean();
    const stale = (a.feeids || []).filter(id => !current.some(c => String(c._id) === String(id)));
    const result = await removeFees(colid, stale);
    kept.push(...result.kept);
    await Assign.updateOne({ _id: a._id }, { $set: { structurename: structure.name, feeids: [...current.map(c => c._id), ...result.kept.map(id => new mongoose.Types.ObjectId(String(id)))] } });
  }
  return { assignments: assignments.length, kept: kept.length };
}
// Delete generated fee rows unless a student ledger entry already uses them (those are kept so ledgers stay valid).
async function removeFees(colid, feeids) {
  if (!feeids.length) return { removed: 0, kept: [] };
  const used = new Set((await Ledger.distinct('feeid', { colid, feeid: { $in: feeids.map(String) } })).map(String));
  const removable = feeids.filter(id => !used.has(String(id)));
  if (removable.length) await Fees.deleteMany({ colid, _id: { $in: removable }, feeconfignewkey: /^fs:/ });
  return { removed: removable.length, kept: feeids.filter(id => used.has(String(id))) };
}

router.post('/structures/save', run(async (req, res) => {
  const values = S.cleanStructure(req.body), colid = req.colid;
  const row = { ...values, colid, user: req.actor.email };
  let structure;
  if (req.body.id) {
    structure = await FeeStructure.findOneAndUpdate({ colid, _id: oid(req.body.id) }, { $set: row }, { new: true, runValidators: true }).lean();
    if (!structure) throw fail('Fee structure not found', 404);
  } else structure = (await FeeStructure.create(row)).toObject();
  const synced = req.body.id ? await resync(colid, structure, req.actor) : { assignments: 0, kept: 0 };
  res.json({ success: true, data: structure, synced });
}));

router.post('/structures/delete', run(async (req, res) => {
  const id = oid(req.body.id);
  const used = await Assign.countDocuments({ colid: req.colid, structureid: id });
  if (used) throw fail(`This structure is assigned to ${used} program-semester${used === 1 ? '' : 's'}. Remove the assignments first.`, 409);
  const advanced = await require('../Models/feestructureadvancedds').countDocuments({ colid: req.colid, structureid: id });
  if (advanced) throw fail(`This structure is used in ${advanced} row${advanced === 1 ? '' : 's'} of Assign structure advanced. Remove them first.`, 409);
  const r = await FeeStructure.deleteOne({ colid: req.colid, _id: id });
  if (!r.deletedCount) throw fail('Fee structure not found', 404);
  res.json({ success: true });
}));

router.get('/assignments', run(async (req, res) => {
  const q = { colid: req.colid };
  if (req.query.structureid) q.structureid = oid(req.query.structureid);
  if (text(req.query.academicyear)) q.academicyear = text(req.query.academicyear);
  if (text(req.query.programcode)) q.programcode = exactRx(req.query.programcode);
  const rows = await Assign.find(q).sort({ academicyear: -1, program: 1, semester: 1, category: 1 }).limit(5000).lean();
  res.json({ data: rows });
}));

router.get('/programwise', run(async (req, res) => {
  const year = text(req.query.academicyear);
  if (!year) throw fail('Select academic year');
  const [programs, assignments, structures] = await Promise.all([
    Program.find({ colid: req.colid, year }).select('program programcode institution').sort({ program: 1 }).lean(),
    Assign.find({ colid: req.colid, academicyear: year }).lean(),
    FeeStructure.find({ colid: req.colid }).lean()
  ]);
  res.json({ year, data: S.programwise(programs, assignments, structures) });
}));

// Check (preview) or save an assignment: structure x programs x semesters x categories for one quota.
async function plan(req) {
  const b = req.body, colid = req.colid, year = text(b.academicyear), quota = text(b.quota);
  const structure = await FeeStructure.findOne({ colid, _id: oid(b.structureid) }).lean();
  if (!structure) throw fail('Fee structure not found', 404);
  if (structure.active !== 'Yes') throw fail('This structure is inactive. Make it active before assigning it.');
  if (!year) throw fail('Select academic year');
  const programIds = ids(b.programids, 'programs');
  const semesters = Array.isArray(b.semesters) ? S.sortSemesters(b.semesters.map(text)) : [];
  if (!semesters.length) throw fail('Select semesters');
  const categories = Array.isArray(b.categories) ? [...new Set(b.categories.map(text))] : [];
  if (!categories.length) throw fail('Select category');
  if (categories.some(c => !S.CATEGORIES.includes(c))) { const known = await Dropdowns.categoryNames(colid), wrong = categories.find(c => !known.includes(c)); if (wrong !== undefined) throw fail(`${wrong || 'The category'} is not in Category master. Add it in Fees setup > Quotas and categories.`); }
  if (!quota) throw fail('Select quota');
  if (!(await Master.exists({ colid, kind: 'quotas', active: 'Yes', name: exactRx(quota) }))) throw fail('Choose a quota from Quota master');
  const programs = await Program.find({ colid, year, _id: { $in: programIds } }).select('program programcode institution').lean();
  if (programs.length !== programIds.length) throw fail('Select programs from Program master for this academic year');
  if (programs.some(p => !text(p.programcode))) throw fail('Every selected program needs a program code in Program master');
  const combos = programs.flatMap(p => semesters.flatMap(semester => categories.map(category => ({
    colid, structureid: structure._id, structurename: structure.name, academicyear: year, institution: p.institution || '', program: p.program, programcode: p.programcode, semester, category, quota
  }))));
  if (combos.length > 2000) throw fail('Select fewer programs, semesters or categories (up to 2,000 combinations at a time)');
  const existing = await Assign.find({ colid, academicyear: year, programcode: { $in: programs.map(p => exactRx(p.programcode)) }, semester: { $in: semesters }, category: { $in: categories }, quota: exactRx(quota) }).lean();
  const find = c => existing.find(e => keyOf(e.programcode) === keyOf(c.programcode) && e.semester === c.semester && e.category === c.category);
  const rows = combos.map(c => { const e = find(c); return { ...c, existing: e ? { _id: e._id, structureid: e.structureid, structurename: e.structurename } : null }; });
  return { structure, rows };
}
const summarize = rows => ({
  total: rows.length,
  add: rows.filter(r => !r.existing).length,
  same: rows.filter(r => r.existing && String(r.existing.structureid) === String(r.structureid)).length,
  replace: rows.filter(r => r.existing && String(r.existing.structureid) !== String(r.structureid)).length
});

router.post('/assign/preview', run(async (req, res) => {
  const { rows } = await plan(req);
  res.json({ success: true, counts: summarize(rows), conflicts: rows.filter(r => r.existing && String(r.existing.structureid) !== String(r.structureid)).slice(0, 50).map(r => ({ program: r.program, programcode: r.programcode, semester: r.semester, category: r.category, structurename: r.existing.structurename })) });
}));

router.post('/assign', run(async (req, res) => {
  const { structure, rows } = await plan(req);
  const counts = summarize(rows);
  if (counts.replace && req.body.replace !== true) throw fail(`${counts.replace} program-semester${counts.replace === 1 ? '' : 's'} already use another structure. Tick "Replace" to move them to ${structure.name}.`, 409);
  let kept = 0;
  for (const r of rows) {
    if (r.existing && String(r.existing.structureid) !== String(r.structureid)) {
      const old = await Assign.findOne({ _id: r.existing._id }).lean();
      const result = await removeFees(req.colid, old?.feeids || []); kept += result.kept.length;
      await Assign.deleteOne({ _id: r.existing._id });
    }
    const { existing, ...a } = r;
    const fees = S.feeRows(a, structure, req.actor);
    await Fees.bulkWrite(fees.map(row => ({ updateOne: { filter: { feeconfignewkey: row.feeconfignewkey }, update: upsertRow(row), upsert: true } })), { ordered: false });
    const feeids = (await Fees.find({ feeconfignewkey: { $in: fees.map(f => f.feeconfignewkey) } }).select('_id').lean()).map(f => f._id);
    await Assign.updateOne({ colid: req.colid, academicyear: a.academicyear, programcode: a.programcode, semester: a.semester, category: a.category, quota: a.quota },
      { $set: { ...a, feeids, user: req.actor.email } }, { upsert: true });
  }
  res.json({ success: true, counts, keptfees: kept });
}));

router.post('/unassign', run(async (req, res) => {
  const list = await Assign.find({ colid: req.colid, _id: { $in: ids(req.body.ids, 'assignments') } }).lean();
  if (!list.length) throw fail('Assignments not found', 404);
  const result = await removeFees(req.colid, list.flatMap(a => a.feeids || []));
  await Assign.deleteMany({ colid: req.colid, _id: { $in: list.map(a => a._id) } });
  res.json({ success: true, removed: list.length, feesremoved: result.removed, feeskept: result.kept.length });
}));


/* ---------- Fees date setup: payment window and fine ranges per academic year, program and semester ---------- */
const DateSetup = require('../Models/feesdatesetupds');
const C = require('../services/feesCollection');
const User = require('../Models/user');

const dateView = (d, today = C.todayIndia()) => {
  const start = C.dayKey(d.startdate), end = C.dayKey(d.enddate);
  const fines = (d.fines || []).map(f => ({ from: C.dayKey(f.from), to: C.dayKey(f.to), amount: f.amount, type: f.type }));
  const status = today < start ? 'Upcoming' : today <= end ? 'Open' : fines.length ? 'Fine applies' : 'Closed';
  return { ...d, startdate: start, enddate: end, fines, status };
};

router.get('/dates', run(async (req, res) => {
  const q = { colid: req.colid };
  if (text(req.query.academicyear)) q.academicyear = text(req.query.academicyear);
  const rows = await DateSetup.find(q).sort({ program: 1, semester: 1 }).lean();
  const today = C.todayIndia();
  res.json({ today, data: rows.map(r => dateView(r, today)).sort((a, b) => a.program.localeCompare(b.program) || a.semester.localeCompare(b.semester, 'en', { numeric: true })) });
}));

// Save one setup (id) or the same dates for several programs x semesters (replaces their existing setup).
router.post('/dates/save', run(async (req, res) => {
  const colid = req.colid, b = req.body || {};
  const dates = C.cleanDates(b);
  const who = { user: req.actor.email, name: req.actor.name || req.actor.email };
  if (b.id) {
    const row = await DateSetup.findOneAndUpdate({ _id: oid(String(b.id)), colid }, { $set: { ...dates, ...who } }, { new: true }).lean();
    if (!row) throw fail('Fees date setup not found', 404);
    return res.json({ success: true, saved: 1, replaced: 0, data: [dateView(row)] });
  }
  const year = text(b.academicyear);
  if (!year) throw fail('Choose the academic year');
  const programs = await Program.find({ colid, year, _id: { $in: ids(b.programids, 'programs') } }).select('program programcode').lean();
  if (!programs.length) throw fail('None of the chosen programs belong to this academic year');
  const semesters = [...new Set((Array.isArray(b.semesters) ? b.semesters : []).map(text).filter(Boolean))];
  if (!semesters.length) throw fail('Choose at least one semester');
  if (programs.length * semesters.length > 2000) throw fail('Choose fewer programs or semesters');
  const ops = programs.filter(p => text(p.programcode)).flatMap(p => semesters.map(semester => ({
    updateOne: { filter: { colid, academicyear: year, programcode: text(p.programcode), semester }, update: { $set: { ...dates, ...who, program: p.program }, $setOnInsert: { colid, academicyear: year, programcode: text(p.programcode), semester } }, upsert: true }
  })));
  const r = await DateSetup.bulkWrite(ops, { ordered: false });
  res.json({ success: true, saved: ops.length, replaced: r.matchedCount || 0 });
}));

router.post('/dates/delete', run(async (req, res) => {
  const r = await DateSetup.deleteMany({ colid: req.colid, _id: { $in: ids(req.body?.ids, 'date setups') } });
  res.json({ success: true, removed: r.deletedCount || 0 });
}));

// Apply to existing students: the unpaid ledger entries of this program-semester get its last date as their due date.
const DueDate = require('../services/ledgerDueDate');
router.get('/dates/apply', run(async (req, res) => res.json({ success: true, ...(await DueDate.preview(req.colid, oid(text(req.query.id)))) })));
router.post('/dates/apply', run(async (req, res) => res.json({ success: true, ...(await DueDate.apply({ ...req.actor, colid: req.colid, email: req.actor.email, name: req.actor.name }, oid(text(req.body?.id)), req.body)) })));

/* ---------- Fees from ledger: create the semester ledger if missing, add any late fine, return what is due ---------- */
// Payment and receipt then use the existing Counter Fee 2 API (/api/v2/counterfee2/pay and /receipt).
router.post('/collect/prepare', run(async (req, res) => {
  const colid = req.colid, b = req.body || {};
  const student = await User.findOne({ _id: oid(String(b.studentid || '')), colid, role: /^student$/i }).lean();
  if (!student) throw fail('Student not found', 404);
  const academicyear = text(b.academicyear), programcode = text(b.programcode), semester = text(b.semester);
  if (!academicyear || !programcode || !semester) throw fail('Choose the academic year, program and semester');
  const today = C.todayIndia(), payday = text(b.payday) || today;
  if (!C.isDay(payday)) throw fail('Choose a valid receipt date');
  if (payday > today) throw fail('Future receipt date is not allowed');
  const scope = { academicyear, programcode, semester }, ledgerQ = Make.scopeQ(colid, student, scope);
  const [setup, old, program] = await Promise.all([Make.setupFor(colid, scope), Make.existing(colid, student, scope), Program.findOne({ colid, year: academicyear, programcode: exactRx(programcode) }).select('program').lean()]);
  const person = { _id: student._id, name: student.name, regno: student.regno, email: student.email, phone: student.phone, category: C.studentCategory(student), quota: student.quota || '', gender: student.gender || '', admissionyear: student.admissionyear || '', photo: student.photo || '' };
  const place = { ...scope, program: program?.program || student.program || '' };
  // No ledger yet: the user first sees the fees and chooses whether gender and quota are matched too.
  if (!old.length && b.create !== true) {
    // Advanced fee collection takes the structure from Assign structure advanced, on the fields that are ticked.
    if (b.advanced === true) return res.json({ success: true, choose: true, scope: place, student: person, duedate: setup ? C.dayKey(setup.enddate) : '', ...(await Advanced.find(colid, student, scope, b.match || {}, b.structureid)) });
    const p = await Make.plan(colid, student, scope, b.match || {});
    return res.json({ success: true, choose: true, scope: place, student: person, duedate: setup ? C.dayKey(setup.enddate) : '', varies: p.varies, total: p.total, other: p.other, conflicts: p.conflicts, problem: p.conflicts.length ? Make.conflictText(p.conflicts, student) : '',
      fees: p.fees.map(f => ({ _id: f._id, feegroup: f.feegroup, feeitem: f.feeeitem, feecategory: f.feecategory, quota: f.quota, gender: f.gender, amount: f.amount })) });
  }
  const { created, existing, nofees } = b.advanced === true ? await Advanced.ensure(colid, student, scope, b.match || {}, b.structureid, req.actor, setup) : await Make.ensure(colid, student, scope, b.match || {}, req.actor, setup);
  const fine = await Make.refreshFine(colid, student, scope, setup, payday, req.actor);
  const all = await Ledger.find(ledgerQ).sort({ feegroup: 1, feeitem: 1 }).lean();
  const rows = all.filter(r => Number(r.balance) > 0).sort((a, b) => String(a.feeid || '').startsWith('fine:') - String(b.feeid || '').startsWith('fine:'));
  const sum = k => C.money(all.reduce((t, r) => t + (Number(r[k]) || 0), 0));
  res.json({
    success: true, created, nofees, existing, fine, cheques: await Advanced.pendingCheques(colid, student),
    setup: setup ? dateView(setup, today) : null,
    scope: place,
    student: person,
    totals: { amount: sum('amount'), paid: sum('paid'), concession: sum('concession'), balance: sum('balance') },
    rows: rows.map(r => ({ ...r, isfine: String(r.feeid || '').startsWith('fine:') }))
  });
}));

module.exports = router;
module.exports.removeFees = removeFees;

// Assign structure advanced (Fees setup) and the matching behind Advanced fee collection.
const crypto = require('node:crypto'), mongoose = require('mongoose');
const Assign = require('../Models/feestructureadvancedds'), { FeeStructure } = require('../Models/feestructureds'), { Master } = require('../Models/feeconfigurationnewds');
const Program = require('../Models/mprograms'), User = require('../Models/user'), Ledger = require('../Models/ledgerstud'), SemesterMaster = require('../Models/semestermasterds'), { Semester } = require('../Models/feeconfigurationnewds');
const S = require('./feesDashboard'), C = require('./feesCollection'), Make = require('./ledgerFromStructure'), { semKey } = require('./examConductRules');
const { fail, text } = S, low = v => S.keyOf(v), MAX = 2000;
// 2026-27, 2026-2027 and 2026 are the same year.
const yearKey = v => { const m = /^(\d{4})(?:\s*[-/–]\s*\d{2,4})?$/.exec(text(v)); return m ? m[1] : low(v); };
const FIELDS = [['admissionyear', 'Admission year', yearKey], ['academicyear', 'Academic year', yearKey], ['program', 'Program', low], ['semester', 'Semester', semKey], ['category', 'Category', low], ['quota', 'Quota', low]];
const keyOf = r => [yearKey(r.admissionyear), yearKey(r.academicyear), low(r.programcode), semKey(r.semester), low(r.category), low(r.quota)].join('|');
const problem = (errors, status = 400) => Object.assign(fail(Object.values(errors)[0], status), { extra: { errors } });
const nameIn = (list, v) => list.find(x => low(x) === low(v)) || '';

async function masters(colid) {
  const [programs, quotas, categories, joined, setSemesters, semesterRows, structures] = await Promise.all([
    Program.find({ colid }).select('year institution program programcode').sort({ program: 1 }).lean(), Master.find({ colid, kind: 'quotas', active: 'Yes' }).select('name').sort({ name: 1 }).lean(),
    require('./feeDropdowns').categoryNames(colid), User.distinct('admissionyear', { colid, role: /^student$/i }), Semester.find({ colid }).select('academicyear programid semester').lean(),
    SemesterMaster.find({ colid, status: { $ne: 'Inactive' } }).select('semester').lean(), FeeStructure.find({ colid }).select('name key active items').sort({ name: 1 }).lean()]);
  const years = [...new Set(programs.map(p => text(p.year)).filter(Boolean))].sort().reverse(), admission = new Map(); for (const y of [...years, ...joined.map(text)]) if (y && !admission.has(yearKey(y))) admission.set(yearKey(y), y);
  return { programs, years, admissionyears: [...admission.values()].sort().reverse(), categories, quotas: quotas.map(q => q.name), semesters: setSemesters, semesterOptions: S.sortSemesters(semesterRows.map(r => r.semester)), structures: structures.map(s => ({ _id: String(s._id), name: s.name, active: s.active, items: s.items.length, total: S.total(s.items) })) };
}
const semestersOf = (m, program, year) => { const own = m.semesters.filter(s => low(s.academicyear) === low(year) && String(s.programid) === String(program._id)).map(s => s.semester); return S.sortSemesters(own.length ? own : m.semesterOptions); };
// Checks one program + semester + category + admission year + quota and returns the row to save.
function row(m, structure, r) {
  const e = {}, year = nameIn(m.years, r.academicyear), admissionyear = m.admissionyears.find(y => yearKey(y) === yearKey(r.admissionyear)) || '', program = m.programs.find(p => low(p.year) === low(year) && low(p.programcode) === low(r.programcode) && text(p.programcode)), category = nameIn(m.categories, r.category), quota = nameIn(m.quotas, r.quota);
  if (!structure) e.structure = text(r.structure) ? `There is no fee structure named ${text(r.structure)}` : 'Choose the fee structure'; else if (structure.active !== 'Yes') e.structure = `${structure.name} is inactive. Make it active first.`;
  if (!admissionyear) e.admissionyear = text(r.admissionyear) ? `Admission year ${text(r.admissionyear)} is not in Program master or on any student` : 'Choose the admission year';
  if (!year) e.academicyear = text(r.academicyear) ? `${text(r.academicyear)} has no programs in Program master` : 'Choose the academic year';
  if (!e.admissionyear && !e.academicyear && /^\d{4}$/.test(yearKey(admissionyear)) && /^\d{4}$/.test(yearKey(year)) && yearKey(admissionyear) > yearKey(year)) e.admissionyear = `Admission year ${admissionyear} is after academic year ${year}`;
  if (!text(r.programcode)) e.programcode = 'Choose the program'; else if (year && !program) e.programcode = `${text(r.programcode)} is not in Program master for ${year}`;
  const list = program ? semestersOf(m, program, year) : [], semester = list.find(s => semKey(s) === semKey(r.semester)) || '';
  if (!text(r.semester)) e.semester = 'Choose the semester'; else if (program && !semester) e.semester = list.length ? `${program.programcode} has no semester ${text(r.semester)}` : 'Add semesters in Semester master first';
  if (!category) e.category = text(r.category) ? `${text(r.category)} is not in Category master` : 'Choose the category';
  if (!quota) e.quota = text(r.quota) ? `${text(r.quota)} is not in Quota master` : 'Choose the quota';
  const doc = { structureid: structure?._id, structurename: structure?.name || text(r.structure), admissionyear: admissionyear || text(r.admissionyear), academicyear: year || text(r.academicyear), institution: program?.institution || '', program: program?.program || text(r.program), programcode: program?.programcode || text(r.programcode), semester: semester || text(r.semester), category: category || text(r.category), quota: quota || text(r.quota) };
  return { doc, errors: e };
}
async function plan(colid, b = {}) {
  const pick = (v, one, many) => { const l = [...new Set((Array.isArray(v) ? v : [v]).map(text).filter(Boolean))]; if (!l.length) throw problem({ [one]: `Choose ${many}` }); return l; };
  const m = await masters(colid), structure = m.structures.find(s => s._id === text(b.structureid)); if (!structure) throw problem({ structure: 'Choose the fee structure' });
  const joined = pick(b.admissionyears, 'admissionyear', 'the admission year'), codes = pick(b.programcodes, 'programcode', 'at least one program'), semesters = pick(b.semesters, 'semester', 'at least one semester'), categories = pick(b.categories, 'category', 'at least one category'), quotas = pick(b.quotas, 'quota', 'at least one quota');
  const n = joined.length * codes.length * semesters.length * categories.length * quotas.length; if (n > MAX) throw fail(`This makes ${n} rows. Choose fewer, up to ${MAX} at a time.`);
  const rows = new Map(); let skipped = 0;
  for (const admissionyear of joined) for (const programcode of codes) for (const semester of semesters) for (const category of categories) for (const quota of quotas) {
    const c = row(m, structure, { academicyear: b.academicyear, admissionyear, programcode, semester, category, quota });
    // Programs of different lengths can be chosen together: a semester one of them does not have is left out for it.
    if (Object.keys(c.errors).join() === 'semester' && codes.length > 1) { skipped += 1; continue; }
    if (Object.keys(c.errors).length) throw problem(c.errors); rows.set(keyOf(c.doc), { ...c.doc, key: keyOf(c.doc) });
  }
  if (!rows.size) throw problem({ semester: 'None of the chosen programs has these semesters' });
  const old = new Map((await Assign.find({ colid, key: { $in: [...rows.keys()] } }).lean()).map(o => [o.key, o])), list = [...rows.values()].map(r => ({ ...r, old: old.get(r.key) || null })), other = list.filter(r => r.old && String(r.old.structureid) !== structure._id);
  return { structure, list, other, counts: { total: list.length, add: list.filter(r => !r.old).length, same: list.length - other.length - list.filter(r => !r.old).length, replace: other.length, skipped } };
}
const brief = r => ({ admissionyear: r.admissionyear, program: r.program, programcode: r.programcode, semester: r.semester, category: r.category, quota: r.quota, structurename: r.old.structurename });
const preview = async (colid, b) => { const p = await plan(colid, b); return { counts: p.counts, conflicts: p.other.slice(0, 50).map(brief) }; };
async function assign(actor, b = {}) {
  const colid = Number(actor.colid), p = await plan(colid, b); if (p.counts.replace && b.replace !== true) throw fail(`${p.counts.replace} of these already use another structure. Tick Replace to move them to ${p.structure.name}.`, 409);
  await Assign.bulkWrite(p.list.map(({ old, ...r }) => ({ updateOne: { filter: { colid, key: r.key }, update: { $set: { ...r, colid, structureid: new mongoose.Types.ObjectId(p.structure._id), user: actor.email } }, upsert: true } })), { ordered: false });
  return p.counts;
}
async function list(colid) {
  const [rows, m, institution] = await Promise.all([Assign.find({ colid }).sort({ academicyear: -1, admissionyear: -1, program: 1, semester: 1, category: 1 }).limit(20000).lean(), masters(colid), require('../Models/insdetails').findOne({ colid }).select('institutionname logolink address').lean()]), by = new Map(m.structures.map(s => [s._id, s]));
  return { rows: rows.map(({ key, colid: c, ...r }) => ({ ...r, _id: String(r._id), structureid: String(r.structureid), structurename: by.get(String(r.structureid))?.name || r.structurename, amount: by.get(String(r.structureid))?.total || 0, active: by.get(String(r.structureid))?.active || 'No' })), options: m, institution: institution || {} };
}
async function summary(colid) {
  const rows = await Assign.find({ colid }).select('structureid programcode admissionyear').lean(), n = f => new Set(rows.map(f)).size;
  return { assignments: rows.length, structures: n(r => String(r.structureid)), programs: n(r => low(r.programcode)), admissionyears: n(r => yearKey(r.admissionyear)) };
}
async function remove(colid, ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX || !ids.every(i => typeof i === 'string' && mongoose.isValidObjectId(i))) throw fail('Select the rows to remove');
  const r = await Assign.deleteMany({ colid, _id: { $in: ids } }); if (!r.deletedCount) throw fail('These rows are already removed', 404); return r.deletedCount;
}
async function checkRows(colid, rows) {
  if (!Array.isArray(rows) || !rows.length) throw fail('The file has no rows'); if (rows.length > 500) throw fail('Upload at most 500 rows at a time');
  const m = await masters(colid), seen = new Map(), out = rows.map((x, i) => { const r = x && typeof x === 'object' ? x : {}, structure = m.structures.find(s => low(s.name) === low(r.structure)), c = row(m, structure, r), rowNumber = Number(r.rowNumber) || i + 2; return { ...c.doc, key: keyOf(c.doc), structure: c.doc.structurename, rowNumber, error: Object.values(c.errors)[0] || '' }; });
  const old = new Map((await Assign.find({ colid, key: { $in: out.map(r => r.key) } }).select('key structurename').lean()).map(o => [o.key, o]));
  for (const r of out) if (!r.error) { if (seen.has(r.key)) r.error = `Same as row ${seen.get(r.key)}`; else if (old.has(r.key)) r.error = `Already assigned to ${old.get(r.key).structurename}`; else seen.set(r.key, r.rowNumber); }
  return out;
}
async function upload(actor, rows) {
  const colid = Number(actor.colid), out = [];
  for (const { rowNumber, error, structure, ...r } of await checkRows(colid, rows)) { let bad = error; if (!bad) try { await Assign.create({ ...r, colid, user: actor.email }); } catch (e) { bad = e.code === 11000 ? 'Already assigned' : 'Could not be saved. Try again.'; } out.push({ ...r, structure, rowNumber, status: bad ? 'Not saved' : 'Saved', error: bad }); }
  return out;
}

/* ---------- Advanced fee collection ---------- */
// match[field] === false leaves that field out. Every other field must be equal on the student and the assignment.
async function find(colid, student, scope, match = {}, structureid = '') {
  const mine = { admissionyear: text(student.admissionyear), academicyear: scope.academicyear, program: scope.programcode, semester: scope.semester, category: C.studentCategory(student), quota: text(student.quota) }, used = FIELDS.filter(([k]) => match?.[k] !== false), blank = used.filter(([k]) => !mine[k]).map(x => x[1].toLowerCase());
  const fields = FIELDS.map(([k, label]) => ({ key: k, label, value: mine[k], on: match?.[k] !== false })), base = { fields, structures: [], fees: [], total: 0, structureid: '', problem: '' };
  if (!used.length) return { ...base, problem: 'Keep at least one field ticked.' };
  if (blank.length) return { ...base, problem: `This student has no ${blank.join(' or ')}. Add it in User management dashboard, or untick it.` };
  const [rows, all] = await Promise.all([Assign.find({ colid }).lean(), FeeStructure.find({ colid, active: 'Yes' }).lean()]), by = new Map(all.map(s => [String(s._id), s])), of = (r, k) => (k === 'program' ? r.programcode : r[k]);
  const fits = rows.filter(r => by.has(String(r.structureid)) && used.every(([k, , norm]) => norm(of(r, k)) === norm(mine[k])));
  // The assignment closest to the student (most fields equal) stands for each structure.
  const near = r => FIELDS.filter(([k, , norm]) => norm(of(r, k)) === norm(mine[k])).length, best = new Map(); for (const r of fits) { const k = String(r.structureid), o = best.get(k); if (!o || near(r) > near(o)) best.set(k, r); }
  const structures = [...best].map(([k, r]) => ({ structureid: k, name: by.get(k).name, total: S.total(by.get(k).items), items: by.get(k).items.length, count: fits.filter(x => String(x.structureid) === k).length, assignment: Object.fromEntries(['_id', 'admissionyear', 'academicyear', 'program', 'programcode', 'semester', 'category', 'quota'].map(f => [f, String(r[f] ?? '')])), near: near(r) })).sort((a, b) => b.near - a.near || a.name.localeCompare(b.name));
  if (!structures.length) return { ...base, problem: 'No structure in Assign structure advanced matches these details. Untick a detail, or assign a structure in Fees setup.' };
  const chosen = structures.length === 1 ? structures[0] : structures.find(s => s.structureid === text(structureid)); if (!chosen) return { ...base, structures };
  const fees = by.get(chosen.structureid).items.filter(i => Number(i.amount) > 0).map(i => ({ _id: `fsa:${chosen.assignment._id}:${crypto.createHash('sha256').update(`${low(i.feecategory)}|${low(i.feeitem)}`).digest('hex').slice(0, 16)}`, feegroup: i.feecategory, feeeitem: i.feeitem, feeitem: i.feeitem, amount: C.money(i.amount), feecategory: C.studentCategory(student) || chosen.assignment.category, quota: chosen.assignment.quota }));
  return { ...base, structures, structureid: chosen.structureid, fees, total: C.money(fees.reduce((t, f) => t + f.amount, 0)), problem: fees.length ? '' : `${chosen.name} has no fee item with an amount.` };
}
async function ensure(colid, student, scope, match, structureid, actor, setup) {
  const old = await Make.existing(colid, student, scope); if (old.length) return { created: 0, existing: old.length, nofees: false };
  return Make.locked(`${colid}|${low(student.regno || student.email)}|${low(scope.academicyear)}|${low(scope.programcode)}|${low(scope.semester)}`, async () => {
    const again = await Make.existing(colid, student, scope); if (again.length) return { created: 0, existing: again.length, nofees: false };
    const p = await find(colid, student, scope, match, structureid); if (p.problem) throw fail(p.problem, 409); if (!p.structureid) throw fail('Several structures match. Choose one of them.', 409);
    const rows = p.fees.map(f => { const r = C.ledgerRow(student, f, scope, setup?.enddate, actor); if (!setup?.enddate) delete r.duedate; return { ...r, comments: 'Advanced fee collection' }; });
    return { created: (await Ledger.insertMany(rows)).length, existing: 0, nofees: false };
  });
}

/* ---------- receipt for a cheque that is not realised yet ---------- */
// Read from the cheque (escrow) records. The student ledger is not touched; realising the cheque works as before.
async function chequeReceipt(colid, transactionid) {
  const Cheque = require('../Models/chequefeespaymentds'), rows = text(transactionid) ? await Cheque.find({ colid, transactionid: text(transactionid) }).sort({ _id: 1 }).lean() : [];
  if (!rows.length) return null;
  const f = rows[0], open = rows.filter(r => !/^(paid|cancelled|bounced|returned|rejected)$/i.test(text(r.status))), stopped = rows.every(r => /cancel|bounce|return|reject/i.test(text(r.status)));
  if (stopped) throw fail(`This cheque is ${text(f.status).toLowerCase()}, so it has no receipt`, 409);
  const items = rows.map(r => ({ ...r, _id: undefined, paidamount: Number(r.chequeamount) || 0 }));
  const receipt = { ...Object.fromEntries(['student', 'regno', 'email', 'phone', 'address', 'academicyear', 'admissionyear', 'program', 'programcode', 'semester', 'section', 'major', 'minor', 'regulation', 'institution', 'collectedbyname', 'collectedby', 'remarks', 'referenceNumber', 'chequenumber', 'paydetails'].map(k => [k, f[k] || ''])), transactionid: f.transactionid, receiptno: `CHQ-${f.transactionid}`, paiddate: f.originaldate, paymode: 'Cheque', misctype: f.misctype || '', bankname: Cheque.bankOf(f), chequedate: Cheque.chequeDateOf(f)?.toISOString().slice(0, 10) || '', totalpaid: C.money(items.reduce((t, i) => t + i.paidamount, 0)), items, pendingcheque: open.length > 0 };
  if (receipt.chequenumber && (!receipt.referenceNumber || receipt.referenceNumber === receipt.paydetails)) receipt.referenceNumber = receipt.chequenumber; // Older screens saved the bank details as the reference.
  return receipt;
}
// Cheques of one student that wait for realisation, one line per payment, so the receipt can be printed again.
async function pendingCheques(colid, student) {
  if (!text(student.regno)) return [];
  const rows = await require('../Models/chequefeespaymentds').find({ colid, regno: text(student.regno), status: 'Pending' }).select('transactionid chequenumber originaldate chequeamount feeitem').sort({ _id: -1 }).limit(200).lean(), by = new Map();
  for (const r of rows) if (r.transactionid) { const o = by.get(r.transactionid) || { transactionid: r.transactionid, chequenumber: r.chequenumber || '', date: r.originaldate, amount: 0, items: [] }; o.amount = C.money(o.amount + (Number(r.chequeamount) || 0)); o.items.push(r.feeitem); by.set(r.transactionid, o); }
  return [...by.values()];
}
module.exports = { pendingCheques, FIELDS, yearKey, keyOf, masters, preview, assign, list, summary, remove, checkRows, upload, find, ensure, chequeReceipt };

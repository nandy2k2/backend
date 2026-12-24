// Conduct examination > Internal marks entry dates 2, mounted at /api/v2/internal-marks-dates-2.
// It uses the same records as Internal marks entry dates, so marks entry opens and closes by them at once.
// colid and the user come from the login token. Exam, regulation, program and semester are checked against their masters on every save.
const router = require('express').Router(), mongoose = require('mongoose'), jwt = require('jsonwebtoken');
const User = require('../Models/user'), Exam = require('../Models/conductexamds'), Program = require('../Models/mprograms'), Regulation = require('../Models/regulationmasterds'), Semester = require('../Models/semestermasterds'), CourseMap = require('../Models/regulationcoursemapds'), Dates = require('../Models/conductexaminternalmarksentrydatesds');
const { canOpen } = require('../services/crm2PageAccess');
const PAGE = '/internal-marks-entry-dates-2', KEYS = ['academicyear', 'regulation', 'examcode', 'programcode', 'semester'];
const text = v => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().replace(/\s+/g, ' ') : ''), key = v => text(v).toLowerCase();
const exact = v => new RegExp(`^${text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), natural = (a, b) => String(a || '').localeCompare(String(b || ''), undefined, { numeric: true });
const uniq = list => { const m = new Map(); for (const v of list) { const t = text(v); if (t && !m.has(key(t))) m.set(key(t), t); } return [...m.values()].sort(natural); };
const fail = (message, status = 400, errors, more) => Object.assign(Error(message), { status, errors, more });
const same = (a, b) => key(a) === key(b), unique = v => KEYS.map(k => key(v[k])).join('|'), klass = v => ['academicyear', 'regulation', 'programcode', 'semester'].map(k => key(v[k])).join('|');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`, show = d => (/^\d{4}-\d\d-\d\d$/.test(d) ? d.split('-').reverse().join('/') : d);
// The same clock as the marks entry check, so both pages always agree on "open".
const today = () => new Date().toISOString().slice(0, 10);
const real = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return y >= 2000 && y <= 2100 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : ''; };
// Reads 2026-10-01, 01-10-2026, 01/10/2026 and Excel's own date numbers. Anything else gives ''.
function toDate(v) {
  const t = text(v); let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:T.*)?$/.exec(t); if (m) return real(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(t); if (m) return real(+m[3], +m[2], +m[1]);
  if (/^\d{5}(\.\d+)?$/.test(t)) { const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(t)) * 864e5); return real(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()); }
  return '';
}
function dateErrors(b) {
  const e = {}, startdate = toDate(b?.startdate), enddate = toDate(b?.enddate);
  if (!text(b?.startdate)) e.startdate = 'Choose the start date'; else if (!startdate) e.startdate = 'Write the start date like 01-10-2026';
  if (!text(b?.enddate)) e.enddate = 'Choose the end date'; else if (!enddate) e.enddate = 'Write the end date like 10-10-2026';
  if (startdate && enddate) { if (enddate < startdate) e.enddate = 'The end date is before the start date'; else if (Date.parse(enddate) - Date.parse(startdate) > 366 * 864e5) e.enddate = 'The dates are more than one year apart'; }
  return { startdate, enddate, errors: e };
}
const overlaps = (a, b) => a.startdate <= b.enddate && b.startdate <= a.enddate;
const run = fn => async (req, res) => { try { res.json(await fn(req, req.actor)); } catch (e) { if (!e.status && e.code !== 11000) console.error('Internal marks entry dates 2', e); res.status(e.status || (e.code === 11000 ? 409 : 500)).json({ message: e.code === 11000 ? 'These dates were just added by someone else. Refresh the page.' : e.status ? e.message : 'Something went wrong. Try again.', errors: e.errors, ...e.more }); } };

router.use(async (req, res, next) => {
  try {
    let id; try { id = jwt.verify(text(req.get('authorization')).replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET); } catch { return res.status(401).json({ message: 'Please log in again' }); }
    const a = id.user && Number(id.colid) ? await User.findOne({ colid: Number(id.colid), email: exact(id.user) }).select('colid name email role').lean() : null;
    if (!a || /^student$/i.test(a.role)) return res.status(403).json({ message: 'Staff login required' });
    if (!await canOpen(a, [PAGE])) return res.status(403).json({ message: 'You do not have access to this page. Ask your administrator to allow it in Menu access.' });
    req.actor = a; res.set('Cache-Control', 'no-store'); next();
  } catch (e) { console.error(e); res.status(500).json({ message: 'Something went wrong. Try again.' }); }
});
async function masters({ colid }) {
  const [exams, regs, programs, sems, map] = await Promise.all([Exam.find({ colid }).select('academicyear regulation examname examcode').lean(), Regulation.find({ colid }).distinct('regulation'), Program.find({ colid }).select('year program name programcode').lean(), Semester.find({ colid, status: { $not: /^inactive$/i } }).distinct('semester'),
    CourseMap.aggregate([{ $match: { colid } }, { $group: { _id: { academicyear: '$academicyear', regulation: '$regulation', program: '$program', programcode: '$programcode', semester: '$semester' } } }])]);
  const classes = new Map(), list = new Map(), seen = new Map();
  for (const { _id: r } of map) { const v = Object.fromEntries(['academicyear', 'regulation', 'program', 'programcode', 'semester'].map(k => [k, text(r[k])])); if (v.academicyear && v.regulation && v.programcode && v.semester && !classes.has(klass(v))) classes.set(klass(v), v); }
  for (const e of exams) { const v = { academicyear: text(e.academicyear), regulation: text(e.regulation), exam: text(e.examname), examcode: text(e.examcode) }, k = `${key(v.academicyear)}|${key(v.examcode)}`; if (!v.academicyear || !v.examcode) continue; const o = list.get(k); if (!o) list.set(k, { ...v, regulations: v.regulation ? [v.regulation] : [] }); else if (v.regulation && !o.regulations.some(r => same(r, v.regulation))) o.regulations.push(v.regulation); }
  for (const p of programs) { const v = { academicyear: text(p.year), program: text(p.program || p.name), programcode: text(p.programcode) }; if (v.academicyear && v.programcode) seen.set(`${key(v.academicyear)}|${key(v.programcode)}`, v); }
  return { exams: [...list.values()].map(({ regulation, ...e }) => e).sort((a, b) => natural(b.academicyear, a.academicyear) || natural(a.exam, b.exam)), regulations: uniq([...regs, ...exams.map(e => e.regulation), ...[...classes.values()].map(c => c.regulation)]), programs: [...seen.values()].sort((a, b) => natural(a.program, b.program)), semesters: uniq([...sems, ...[...classes.values()].map(c => c.semester)]), classes: [...classes.values()].sort((a, b) => natural(a.program, b.program) || natural(a.semester, b.semester)) };
}
// Names and codes are taken from the masters. Marks entry compares them letter by letter, so spelling must match.
function cleanExam(b, m) {
  const errors = {}, v = {}, code = key(b?.examcode), year = key(b?.academicyear), found = m.exams.filter(e => key(e.examcode) === code && (!year || key(e.academicyear) === year));
  if (!code) errors.examcode = 'Choose the exam'; else if (!found.length) errors.examcode = year && m.exams.some(e => key(e.examcode) === code) ? 'This exam belongs to another academic year' : 'This exam code is not in Create exam'; else if (found.length > 1) errors.academicyear = 'This exam code is used in more than one academic year. Enter the academic year.';
  else Object.assign(v, { academicyear: found[0].academicyear, exam: found[0].exam, examcode: found[0].examcode });
  const wanted = text(b?.regulation) || (found.length === 1 && found[0].regulations.length === 1 ? found[0].regulations[0] : ''), reg = m.regulations.find(r => same(r, wanted));
  if (!wanted) errors.regulation = 'Choose the regulation'; else if (!reg) errors.regulation = 'This regulation is not in Regulation master'; else v.regulation = reg;
  return { v, errors };
}
function cleanClass(b, v, m) {
  const errors = {}, code = key(b?.programcode), here = m.classes.filter(c => same(c.academicyear, v.academicyear) && same(c.regulation, v.regulation));
  const inMap = here.find(c => key(c.programcode) === code), program = inMap || m.programs.find(p => key(p.programcode) === code && same(p.academicyear, v.academicyear)), out = {};
  if (!code) errors.programcode = 'Choose the program'; else if (!program) errors.programcode = `Program code ${text(b.programcode)} is not in this academic year`; else Object.assign(out, { program: program.program || program.programcode, programcode: program.programcode });
  const mine = here.filter(c => key(c.programcode) === code), sem = (mine.find(c => same(c.semester, b?.semester)) || {}).semester || (mine.length ? '' : m.semesters.find(s => same(s, b?.semester)));
  if (!text(b?.semester)) errors.semester = 'Choose the semester'; else if (!sem) errors.semester = mine.length ? `Semester ${text(b.semester)} of this program has no course in Regulation course map` : 'This semester is not in Semester master'; else out.semester = sem;
  return { out, errors };
}
const first = e => Object.values(e)[0], doc = (a, v) => ({ ...v, colid: a.colid, user: a.email });
const label = r => `${r.programcode} semester ${r.semester}`, clash = (r, o) => `${label(r)}: ${o.exam || o.examcode} is also open ${show(o.startdate)} to ${show(o.enddate)}`;
const good = r => toDate(r.startdate) === r.startdate && toDate(r.enddate) === r.enddate;
// Another exam of the same class that is open on the same days. It is allowed, but only after the user agrees.
const clashes = (list, rows) => { const by = new Map(); for (const r of rows) if (good(r)) by.set(klass(r), [...(by.get(klass(r)) || []), r]); return list.flatMap(v => (by.get(klass(v)) || []).filter(o => !same(o.examcode, v.examcode) && overlaps(v, o)).map(o => ({ v, o }))); };
function agree(list, rows, body) { const c = clashes(list, rows); if (c.length && body.allowoverlap !== true) throw fail(`${plural(c.length, 'class')}`.replace(/classs$/, 'classes') + ' will have two exams open for marks on the same days', 409, undefined, { overlap: c.slice(0, 50).map(x => clash(x.v, x.o)) }); }
const all = a => Dates.find({ colid: a.colid }).select('-colid -__v').lean();

router.get('/', run(async (req, a) => {
  const [m, rows] = await Promise.all([masters(a), all(a)]);
  return { ...m, today: today(), years: uniq([...m.exams.map(e => e.academicyear), ...rows.map(r => r.academicyear)]).reverse(), rows: rows.map(r => ({ ...r, _id: String(r._id) })).sort((x, y) => natural(x.program, y.program) || natural(x.semester, y.semester)) };
}));
// Adds the same dates to many classes of one exam.
router.post('/save', run(async (req, a) => {
  const m = await masters(a), { v, errors } = cleanExam(req.body, m), d = dateErrors(req.body), list = Array.isArray(req.body.classes) ? req.body.classes : [], out = []; Object.assign(errors, d.errors);
  if (!list.length) errors.classes = 'Choose at least one program and semester'; else if (list.length > 500) errors.classes = 'Choose at most 500 at a time';
  if (!errors.classes && !errors.examcode && !errors.academicyear && !errors.regulation) for (const c of list) { const r = cleanClass(c, v, m); if (Object.keys(r.errors).length) { errors.classes = first(r.errors); break; } const x = { ...v, ...r.out, startdate: d.startdate, enddate: d.enddate }; if (out.some(o => unique(o) === unique(x))) { errors.classes = `${label(x)} is chosen twice`; break; } out.push(x); }
  if (Object.keys(errors).length) throw fail(first(errors), 400, errors);
  const rows = await all(a), have = new Set(rows.map(unique)), old = out.filter(x => have.has(unique(x)));
  if (old.length) { const message = `Dates are already added for ${old.slice(0, 5).map(label).join(', ')}${old.length > 5 ? ` and ${old.length - 5} more` : ''}. Open them to change the dates.`; throw fail(message, 409, { classes: message }); }
  agree(out, rows, req.body); await Dates.insertMany(out.map(x => doc(a, x))); return { message: `Dates added for ${plural(out.length, 'class').replace(/classs$/, 'classes')}` };
}));
const oid = v => { if (typeof v !== 'string' || !mongoose.isValidObjectId(v)) throw fail('Invalid record'); return v; };
router.post('/update', run(async (req, a) => {
  const id = oid(req.body.id), [m, rows] = await Promise.all([masters(a), all(a)]), old = rows.find(r => String(r._id) === id); if (!old) throw fail('These dates were not found. Refresh the page.', 404);
  const d = dateErrors(req.body), moved = KEYS.some(k => req.body[k] !== undefined && text(req.body[k]) !== text(old[k])); let v = {}, errors = { ...d.errors };
  // An old record keeps its exam and program when only its dates are changed.
  if (moved) { const e = cleanExam(req.body, m), c = cleanClass(req.body, e.v, m); errors = { ...e.errors, ...c.errors, ...errors }; v = { ...e.v, ...c.out }; } else v = Object.fromEntries([...KEYS, 'exam', 'program'].map(k => [k, old[k]]));
  if (Object.keys(errors).length) throw fail(first(errors), 400, errors);
  const next = { ...v, startdate: d.startdate, enddate: d.enddate }, others = rows.filter(r => String(r._id) !== id); if (others.some(r => unique(r) === unique(next))) { const message = `Dates are already added for ${label(next)} in this exam`; throw fail(message, 409, { semester: message }); }
  agree([next], others, req.body); await Dates.updateOne({ _id: id, colid: a.colid }, { $set: { ...next, user: a.email } }, { runValidators: true }); return { message: 'Dates saved' };
}));
// New dates for several records. An empty box keeps the date each record already has.
router.post('/dates', run(async (req, a) => {
  if (!Array.isArray(req.body.ids) || !req.body.ids.length || req.body.ids.length > 500) throw fail('Select 1 to 500 records'); const ids = new Set(req.body.ids.map(oid));
  if (!text(req.body.startdate) && !text(req.body.enddate)) throw fail('Enter a new start date or end date', 400, { startdate: 'Enter a new start date or end date' });
  const rows = await all(a), next = rows.filter(r => ids.has(String(r._id))).map(r => ({ ...r, startdate: text(req.body.startdate) || r.startdate, enddate: text(req.body.enddate) || r.enddate })); if (next.length !== ids.size) throw fail('Some of these were not found. Refresh the page.', 404);
  for (const r of next) { const d = dateErrors(r); if (Object.keys(d.errors).length) throw fail(`${label(r)}: ${first(d.errors)}`, 400, d.errors); Object.assign(r, { startdate: d.startdate, enddate: d.enddate }); }
  const merged = rows.map(r => next.find(n => String(n._id) === String(r._id)) || r); agree(next, merged, req.body);
  await Dates.bulkWrite(next.map(r => ({ updateOne: { filter: { _id: r._id, colid: a.colid }, update: { $set: { startdate: r.startdate, enddate: r.enddate, user: a.email } } } }))); return { message: `Dates changed for ${next.length}` };
}));
router.post('/delete', run(async (req, a) => {
  if (!Array.isArray(req.body.ids) || !req.body.ids.length || req.body.ids.length > 500) throw fail('Select 1 to 500 records'); const r = await Dates.deleteMany({ _id: { $in: req.body.ids.map(oid) }, colid: a.colid });
  if (!r.deletedCount) throw fail('These dates were not found. Refresh the page.', 404); return { message: `${r.deletedCount} deleted` };
}));
// One row for each program and semester. A class that already has dates gets the new ones; the check says so first.
async function check(raw, a) {
  if (!Array.isArray(raw) || !raw.length) throw fail('There are no rows to upload'); if (raw.length > 2000) throw fail('Upload at most 2,000 rows at a time');
  const [m, saved] = await Promise.all([masters(a), all(a)]), seen = new Map(), have = new Map(saved.map(r => [unique(r), r]));
  const rows = raw.map((r, i) => {
    const e = cleanExam(r, m), okay = !e.errors.examcode && !e.errors.academicyear && !e.errors.regulation, c = okay ? cleanClass(r, e.v, m) : { out: {}, errors: {} }, d = dateErrors(r), errors = /^sample/i.test(text(r?.exam)) ? { exam: 'This is the sample row. Replace it with your own data.' } : { ...e.errors, ...c.errors, ...d.errors };
    return { rowNumber: Number(r?.rowNumber) || i + 2, ...Object.fromEntries([...KEYS, 'exam', 'program'].map(k => [k, text(r?.[k])])), ...e.v, ...c.out, startdate: d.startdate || text(r?.startdate), enddate: d.enddate || text(r?.enddate), error: Object.values(errors).join('. ') };
  });
  for (const r of rows) if (!r.error) { const k = unique(r), o = have.get(k); if (seen.has(k)) { r.error = `Same class and exam as row ${seen.get(k)}`; continue; } seen.set(k, r.rowNumber); if (o) { r.id = String(o._id); r.warning = o.startdate === r.startdate && o.enddate === r.enddate ? 'Already has these dates' : `Will change ${show(o.startdate)} to ${show(o.enddate)}`; } }
  const fresh = rows.filter(r => !r.error), keys = new Set(fresh.map(unique)), after = [...saved.filter(r => !keys.has(unique(r))), ...fresh];
  for (const { v, o } of clashes(fresh, after)) v.warning = [v.warning, `Same days as ${o.exam || o.examcode}`].filter(Boolean).join('. ');
  return rows;
}
router.post('/upload/check', run(async (req, a) => ({ rows: await check(req.body.rows, a) })));
router.post('/upload', run(async (req, a) => {
  const rows = await check(req.body.rows, a), results = [];
  for (const { rowNumber, error, warning, id, ...v } of rows) { let e = error; if (!e) try { if (id) await Dates.updateOne({ _id: id, colid: a.colid }, { $set: { startdate: v.startdate, enddate: v.enddate, user: a.email } }); else await Dates.create(doc(a, v)); } catch (x) { e = x.code === 11000 ? 'Dates were just added by someone else' : 'Could not be saved. Try again.'; } results.push({ rowNumber, name: v.exam || v.examcode || '-', item: `${v.programcode || '-'}, semester ${v.semester || '-'}`, status: e ? 'Failed' : id ? 'Updated' : 'Saved', error: e }); }
  return { results };
}));
Object.assign(router, { toDate, dateErrors, cleanExam, cleanClass, clashes });
module.exports = router;

// University setup > Practical batch assignment, mounted at /api/v2/practical-batch-assignment.
// colid and the user come from the login token. Year, program and semester are checked against their masters on every save.
const router = require('express').Router(), mongoose = require('mongoose'), jwt = require('jsonwebtoken');
const User = require('../Models/user'), Program = require('../Models/mprograms'), Semester = require('../Models/semestermasterds'), CourseMap = require('../Models/regulationcoursemapds'), Batch = require('../Models/practicalbatchassignmentds');
const { canOpen } = require('../services/crm2PageAccess');
const PAGE = '/practical-batch-assignment', MAX = 30;
const text = v => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().replace(/\s+/g, ' ') : ''), key = v => text(v).toLowerCase();
const exact = v => new RegExp(`^${text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), natural = (a, b) => a.localeCompare(b, undefined, { numeric: true });
const uniq = list => { const m = new Map(); for (const v of list) { const t = text(v); if (t && !/^na$/i.test(t) && !m.has(key(t))) m.set(key(t), t); } return [...m.values()].sort(natural); };
const fail = (message, status = 400, errors) => Object.assign(Error(message), { status, errors });
const unique = v => [v.academicyear, v.programcode, v.program, v.semester, v.batch].map(key).join('|'), place = v => [v.academicyear, v.programcode, v.program, v.semester].map(key).join('|');
const run = fn => async (req, res) => { try { res.json(await fn(req, req.actor)); } catch (e) { if (!e.status && e.code !== 11000) console.error('Practical batch assignment', e); res.status(e.status || (e.code === 11000 ? 409 : 500)).json({ message: e.code === 11000 ? 'This batch was just added by someone else. Refresh the page.' : e.status ? e.message : 'Something went wrong. Try again.', errors: e.errors }); } };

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
  const [programs, semesters, mapped] = await Promise.all([Program.find({ colid }).select('year program name programcode').lean(), Semester.find({ colid, status: { $not: /^inactive$/i } }).distinct('semester'), CourseMap.distinct('semester', { colid })]), seen = new Map();
  for (const p of programs) { const v = { year: text(p.year), program: text(p.program || p.name), programcode: text(p.programcode) }; if (v.year && v.program && v.programcode) seen.set([v.year, v.programcode, v.program].map(key).join('|'), v); }
  return { programs: [...seen.values()].sort((a, b) => natural(a.program, b.program)), semesters: uniq([...semesters, ...mapped]) };
}
const batchError = b => (!b ? 'Enter the batch' : b.length > MAX ? `Use at most ${MAX} letters` : /[|<>]/.test(b) ? 'Do not use | < or >' : '');
// The names are taken from the masters, so "bsc" and "BSC" are always saved in the same way.
function clean(b, m) {
  const v = { academicyear: text(b?.academicyear), program: text(b?.program), programcode: text(b?.programcode), semester: text(b?.semester) }, errors = {}, year = m.programs.find(p => key(p.year) === key(v.academicyear));
  if (!v.academicyear) errors.academicyear = 'Choose the academic year'; else if (!year) errors.academicyear = 'No program in Program master has this academic year'; else v.academicyear = year.year;
  if (!v.programcode && !v.program) errors.program = 'Choose the program';
  else if (year) { const found = m.programs.filter(p => key(p.year) === key(year.year) && (!v.programcode || key(p.programcode) === key(v.programcode)) && (!v.program || key(p.program) === key(v.program))); if (!found.length) errors.program = 'This program and code are not in Program master for the academic year'; else if (found.length > 1) errors.program = 'More than one program matches. Enter the program and its code.'; else Object.assign(v, { program: found[0].program, programcode: found[0].programcode }); }
  const s = m.semesters.find(x => key(x) === key(v.semester)); if (!v.semester) errors.semester = 'Choose the semester'; else if (!s) errors.semester = 'This semester is not in Semester master'; else v.semester = s;
  return { value: v, errors };
}
const first = e => Object.values(e)[0], doc = (a, v) => ({ ...v, colid: a.colid, uniquekey: unique(v), user: a.email });

router.get('/', run(async (req, a) => {
  const [m, rows] = await Promise.all([masters(a), Batch.find({ colid: a.colid }).select('-uniquekey -colid -__v').lean()]);
  return { ...m, years: uniq([...m.programs.map(p => p.year), ...rows.map(r => r.academicyear)]).reverse(), rows: rows.map(r => ({ ...r, _id: String(r._id) })).sort((x, y) => natural(y.academicyear, x.academicyear) || natural(x.program, y.program) || natural(x.semester, y.semester) || natural(x.batch, y.batch)) };
}));
router.post('/save', run(async (req, a) => {
  const { value, errors } = clean(req.body, await masters(a)), list = (Array.isArray(req.body.batches) ? req.body.batches : []).map(text), seen = new Set();
  if (!list.length) errors.batches = 'Enter at least one batch'; else if (list.length > 50) errors.batches = 'Add at most 50 batches at a time';
  for (const b of list) { if (errors.batches) break; const e = batchError(b); if (e) errors.batches = b ? `${b.slice(0, 40)}: ${e}` : e; else if (seen.has(key(b))) errors.batches = `${b} is entered twice`; seen.add(key(b)); }
  if (Object.keys(errors).length) throw fail(first(errors), 400, errors);
  const docs = list.map(batch => doc(a, { ...value, batch })), old = await Batch.find({ colid: a.colid, uniquekey: { $in: docs.map(d => d.uniquekey) } }).distinct('batch');
  if (old.length) { const message = `Already added for this semester: ${old.sort(natural).join(', ')}`; throw fail(message, 409, { batches: message }); }
  await Batch.insertMany(docs); return { message: `${docs.length} batch${docs.length === 1 ? '' : 'es'} added to ${value.program}, semester ${value.semester}` };
}));
const oid = v => { if (typeof v !== 'string' || !mongoose.isValidObjectId(v)) throw fail('Invalid record'); return v; };
router.post('/update', run(async (req, a) => {
  const old = await Batch.findOne({ _id: oid(req.body.id), colid: a.colid }), batch = text(req.body.batch), e = batchError(batch); if (!old) throw fail('This batch was not found. Refresh the page.', 404); if (e) throw fail(e, 400, { batch: e });
  const uniquekey = unique({ ...old.toObject(), batch }); if (await Batch.exists({ colid: a.colid, uniquekey, _id: { $ne: old._id } })) throw fail(`${batch} is already added for this semester`, 409, { batch: `${batch} is already added for this semester` });
  await Batch.updateOne({ _id: old._id, colid: a.colid }, { $set: { batch, uniquekey, user: a.email } }); return { message: `${batch} saved` };
}));
router.post('/delete', run(async (req, a) => {
  if (!Array.isArray(req.body.ids) || !req.body.ids.length || req.body.ids.length > 500) throw fail('Select 1 to 500 batches'); const r = await Batch.deleteMany({ _id: { $in: req.body.ids.map(oid) }, colid: a.colid });
  if (!r.deletedCount) throw fail('These batches were not found. Refresh the page.', 404); return { message: `${r.deletedCount} batch${r.deletedCount === 1 ? '' : 'es'} deleted` };
}));
// One row for each batch. The rows are checked again when they are saved.
async function check(raw, a) {
  if (!Array.isArray(raw) || !raw.length) throw fail('There are no rows to upload'); if (raw.length > 2000) throw fail('Upload at most 2,000 rows at a time');
  const m = await masters(a), seen = new Map(), rows = raw.map((r, i) => { const c = clean(r, m), batch = text(r?.batch), e = batchError(batch); if (e) c.errors.batch = e; if (/^sample/i.test(text(r?.program))) c.errors = { program: 'This is the sample row. Replace it with your own data.' }; return { rowNumber: Number(r?.rowNumber) || i + 2, ...c.value, batch, error: Object.values(c.errors).join('. ') }; });
  const old = new Set(await Batch.find({ colid: a.colid, uniquekey: { $in: rows.filter(r => !r.error).map(unique) } }).distinct('uniquekey'));
  for (const r of rows) if (!r.error) { const k = unique(r); if (seen.has(k)) r.error = `Same as row ${seen.get(k)}`; else if (old.has(k)) r.error = 'This batch is already added for the semester'; else seen.set(k, r.rowNumber); }
  return rows;
}
router.post('/upload/check', run(async (req, a) => ({ rows: await check(req.body.rows, a) })));
router.post('/upload', run(async (req, a) => {
  const rows = await check(req.body.rows, a), results = [];
  for (const { rowNumber, error, ...v } of rows) { let e = error; if (!e) try { await Batch.create(doc(a, v)); } catch (x) { e = x.code === 11000 ? 'This batch is already added for the semester' : 'Could not be saved. Try again.'; } results.push({ rowNumber, name: `${v.program || '-'}, semester ${v.semester || '-'}`, item: v.batch, status: e ? 'Failed' : 'Saved', error: e }); }
  return { results };
}));
Object.assign(router, { clean, batchError, place });
module.exports = router;

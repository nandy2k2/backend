// University setup > Section master and its copy Menu Master > Class Entry, mounted at /api/v2/section-master.
// colid and the user come from the login token. Program and semester are checked against their masters on every save.
const router = require('express').Router(), mongoose = require('mongoose'), jwt = require('jsonwebtoken');
const User = require('../Models/user'), Section = require('../Models/sectionmasterds'), M = require('../services/studentMasters');
const { canOpen } = require('../services/crm2PageAccess');
const { text, key, natural } = M, PAGE = '/section-master', COPY = '/menu-master/class-entry', MAX = 30;
const exact = v => new RegExp(`^${text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
const fail = (message, status = 400, errors) => Object.assign(Error(message), { status, errors }), first = e => Object.values(e)[0];
const unique = v => [v.programcode, v.semester, v.section].map(key).join('|');
const run = fn => async (req, res) => { try { res.json(await fn(req, req.actor)); } catch (e) { if (!e.status && e.code !== 11000) console.error('Section master', e); res.status(e.status || (e.code === 11000 ? 409 : 500)).json({ message: e.code === 11000 ? 'This section was just added by someone else. Refresh the page.' : e.status ? e.message : 'Something went wrong. Try again.', errors: e.errors }); } };
router.use(async (req, res, next) => {
  try {
    let id; try { id = jwt.verify(text(req.get('authorization')).replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET); } catch { return res.status(401).json({ message: 'Please log in again' }); }
    const a = id.user && Number(id.colid) ? await User.findOne({ colid: Number(id.colid), email: exact(id.user) }).select('colid name email role').lean() : null;
    if (!a || /^student$/i.test(a.role)) return res.status(403).json({ message: 'Staff login required' });
    // Users who add students may also read and add sections from the student form. The rest needs the page itself.
    const shared = (req.method === 'GET' && req.path === '/') || req.path === '/save';
    if (!await canOpen(a, shared ? [PAGE, COPY, '/user-management-dashboard'] : [PAGE, COPY])) return res.status(403).json({ message: 'You do not have access to this page. Ask your administrator to allow it in Menu access.' });
    req.actor = a; res.set('Cache-Control', 'no-store'); next();
  } catch (e) { console.error(e); res.status(500).json({ message: 'Something went wrong. Try again.' }); }
});
const sectionError = s => (!s ? 'Enter the section' : s.length > MAX ? `Use at most ${MAX} letters` : /[|<>]/.test(s) ? 'Do not use | < or >' : /^na$/i.test(s) ? 'NA is not a section' : '');
const activeOf = v => (!text(v) || /^(yes|y|active)$/i.test(text(v)) ? 'Yes' : /^(no|n|inactive)$/i.test(text(v)) ? 'No' : '');
const place = (b, m) => { const errors = {}, r = text(b?.program) || text(b?.programcode) ? M.findProgram(b, m) : { error: 'Choose the program' }; if (r.error) errors.program = r.error; return { program: r.program, errors }; };
const semesterOf = (s, m) => m.semesters.find(x => key(x) === key(s));
// Students in each section, so that a section in use is never deleted or renamed.
async function counts(colid) {
  const rows = await User.aggregate([{ $match: { colid, role: /^student$/i } }, { $group: { _id: { c: '$programcode', p: '$program', s: '$semester', n: '$section' }, n: { $sum: 1 } } }]), m = new Map();
  for (const r of rows) { const v = { programcode: text(r._id.c), program: text(r._id.p), semester: text(r._id.s), section: text(r._id.n) }; if (!v.programcode || !v.semester || !v.section) continue; const k = unique(v), o = m.get(k); if (o) o.students += r.n; else m.set(k, { ...v, students: r.n }); }
  return m;
}
// Sections that students already have but the master does not.
function missing(used, rows, m) {
  const have = new Set(rows.map(unique)), out = new Map();
  for (const v of used.values()) { if (sectionError(v.section) || have.has(unique(v))) continue; const p = m.programs.filter(x => key(x.programcode) === key(v.programcode)), q = p.length > 1 ? p.find(x => key(x.program) === key(v.program)) || p[0] : p[0], semester = semesterOf(v.semester, m); if (q && semester) out.set(unique(v), { program: q.program, programcode: q.programcode, semester, section: v.section, students: v.students }); }
  return [...out.values()];
}
const doc = (a, v, active = 'Yes') => ({ program: v.program, programcode: v.programcode, semester: v.semester, section: v.section, active, colid: a.colid, uniquekey: unique(v), user: a.email });
const all = async a => { const [m, rows, used] = await Promise.all([M.load(a.colid), Section.find({ colid: a.colid }).lean(), counts(a.colid)]); return { m, rows, used }; };

router.get('/', run(async (req, a) => {
  const { m, rows, used } = await all(a);
  return { programs: m.programs, semesters: m.semesters, fromstudents: missing(used, rows, m).length, rows: rows.map(r => ({ _id: String(r._id), program: r.program, programcode: r.programcode, semester: r.semester, section: r.section, active: r.active, students: used.get(unique(r))?.students || 0 })).sort((x, y) => natural(x.program, y.program) || natural(x.semester, y.semester) || natural(x.section, y.section)) };
}));
router.post('/save', run(async (req, a) => {
  const m = await M.load(a.colid), b = req.body || {}, { program, errors } = place(b, m), asked = Array.isArray(b.semesters) ? b.semesters.map(text) : [], list = (Array.isArray(b.sections) ? b.sections : []).map(text), seen = new Set(), active = activeOf(b.active);
  const semesters = [...new Set(asked.map(s => semesterOf(s, m)).filter(Boolean))];
  if (!asked.length) errors.semesters = 'Choose at least one semester'; else if (asked.some(s => !semesterOf(s, m))) errors.semesters = 'A chosen semester is not in Semester master';
  if (!list.length) errors.sections = 'Enter at least one section'; else if (list.length > 50) errors.sections = 'Add at most 50 sections at a time';
  for (const s of list) { if (errors.sections) break; const e = sectionError(s); if (e) errors.sections = s ? `${s.slice(0, 40)}: ${e}` : e; else if (seen.has(key(s))) errors.sections = `${s} is entered twice`; seen.add(key(s)); }
  if (!active) errors.active = 'Active must be Yes or No';
  if (Object.keys(errors).length) throw fail(first(errors), 400, errors);
  const docs = semesters.flatMap(semester => list.map(section => doc(a, { ...program, semester, section }, active))), old = await Section.find({ colid: a.colid, uniquekey: { $in: docs.map(d => d.uniquekey) } }).select('semester section').lean();
  if (old.length) { const message = `Already added: ${old.map(o => `${o.section} in semester ${o.semester}`).sort(natural).slice(0, 10).join(', ')}`; throw fail(message, 409, { sections: message }); }
  await Section.insertMany(docs); return { message: `${docs.length} section${docs.length === 1 ? '' : 's'} added to ${program.program}` };
}));
const oid = v => { if (typeof v !== 'string' || !mongoose.isValidObjectId(v)) throw fail('Invalid record'); return v; };
const chosen = async (req, a) => { const ids = req.body?.ids; if (!Array.isArray(ids) || !ids.length || ids.length > 500) throw fail('Select 1 to 500 sections'); const rows = await Section.find({ _id: { $in: ids.map(oid) }, colid: a.colid }).lean(); if (!rows.length) throw fail('These sections were not found. Refresh the page.', 404); return rows; };
router.post('/update', run(async (req, a) => {
  const old = await Section.findOne({ _id: oid(req.body?.id), colid: a.colid }).lean(); if (!old) throw fail('This section was not found. Refresh the page.', 404);
  const section = text(req.body.section), active = activeOf(req.body.active), errors = {}, e = sectionError(section), next = { ...old, section }; if (e) errors.section = e; if (!active) errors.active = 'Active must be Yes or No';
  if (!e && section !== old.section) { const n = (await counts(a.colid)).get(unique(old))?.students || 0; if (n) errors.section = `${n} student${n === 1 ? ' is' : 's are'} in this section, so its name cannot be changed`; else if (await Section.exists({ colid: a.colid, uniquekey: unique(next), _id: { $ne: old._id } })) errors.section = `${section} is already added for this semester`; }
  if (Object.keys(errors).length) throw fail(first(errors), 400, errors);
  await Section.updateOne({ _id: old._id, colid: a.colid }, { $set: { section, active, uniquekey: unique(next), user: a.email } }); return { message: `Section ${section} saved` };
}));
router.post('/active', run(async (req, a) => {
  const active = ['Yes', 'No'].includes(req.body?.active) ? req.body.active : ''; if (!active) throw fail('Active must be Yes or No'); const rows = await chosen(req, a);
  await Section.updateMany({ _id: { $in: rows.map(r => r._id) }, colid: a.colid }, { $set: { active, user: a.email } }); return { message: `${rows.length} section${rows.length === 1 ? '' : 's'} set to ${active === 'Yes' ? 'active' : 'inactive'}` };
}));
router.post('/delete', run(async (req, a) => {
  const rows = await chosen(req, a), used = await counts(a.colid), busy = rows.filter(r => used.has(unique(r)));
  if (busy.length) throw fail(`Students are in ${busy.slice(0, 5).map(r => `${r.programcode} semester ${r.semester} section ${r.section}`).join(', ')}${busy.length > 5 ? ` and ${busy.length - 5} more` : ''}. Set Active to No instead.`, 409);
  await Section.deleteMany({ _id: { $in: rows.map(r => r._id) }, colid: a.colid }); return { message: `${rows.length} section${rows.length === 1 ? '' : 's'} deleted` };
}));
router.get('/from-students', run(async (req, a) => { const { m, rows, used } = await all(a); return { rows: missing(used, rows, m) }; }));
router.post('/from-students', run(async (req, a) => {
  const { m, rows, used } = await all(a), docs = missing(used, rows, m).map(v => doc(a, v)); if (!docs.length) throw fail('Every section of your students is already here');
  await Section.bulkWrite(docs.map(d => ({ updateOne: { filter: { colid: d.colid, uniquekey: d.uniquekey }, update: { $setOnInsert: d }, upsert: true } }))); return { message: `${docs.length} section${docs.length === 1 ? '' : 's'} added from your students` };
}));
// One row for each section. The rows are checked again when they are saved.
async function check(raw, a) {
  if (!Array.isArray(raw) || !raw.length) throw fail('There are no rows to upload'); if (raw.length > 2000) throw fail('Upload at most 2,000 rows at a time');
  const m = await M.load(a.colid), seen = new Map(), rows = raw.map((r, i) => {
    const { program, errors } = place(r, m), semester = semesterOf(r?.semester, m), section = text(r?.section), active = activeOf(r?.active), e = sectionError(section);
    if (!text(r?.semester)) errors.semester = 'Enter the semester'; else if (!semester) errors.semester = 'This semester is not in Semester master'; if (e) errors.section = e; if (!active) errors.active = 'Active must be Yes or No';
    return { rowNumber: Number(r?.rowNumber) || i + 2, program: program?.program || text(r?.program), programcode: program?.programcode || text(r?.programcode), semester: semester || text(r?.semester), section, active: active || text(r?.active), error: /^sample/i.test(text(r?.program)) ? 'This is the sample row. Replace it with your own data.' : Object.values(errors).join('. ') };
  });
  const old = new Set(await Section.find({ colid: a.colid, uniquekey: { $in: rows.filter(r => !r.error).map(unique) } }).distinct('uniquekey'));
  for (const r of rows) if (!r.error) { const k = unique(r); if (seen.has(k)) r.error = `Same as row ${seen.get(k)}`; else if (old.has(k)) r.error = 'This section is already added for the semester'; else seen.set(k, r.rowNumber); }
  return rows;
}
router.post('/upload/check', run(async (req, a) => ({ rows: await check(req.body?.rows, a) })));
router.post('/upload', run(async (req, a) => {
  const results = [];
  for (const { rowNumber, error, ...v } of await check(req.body?.rows, a)) { let e = error; if (!e) try { await Section.create(doc(a, v, v.active)); } catch (x) { e = x.code === 11000 ? 'This section is already added for the semester' : 'Could not be saved. Try again.'; } results.push({ rowNumber, name: `${v.program || '-'}, semester ${v.semester || '-'}`, item: v.section, status: e ? 'Failed' : 'Saved', error: e }); }
  return { results };
}));
Object.assign(router, { sectionError, activeOf, missing, unique });
module.exports = router;

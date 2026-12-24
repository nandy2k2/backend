// Teaching scheme of Academic coordinator dashboard 2 (/api/v2/academic-coordinator-2/schemes). A scheme is applied to
// courses of the regulation course map: the course keeps L, T, P, S and the scheme name, and C becomes its credit.
const Scheme = require('../Models/teachingschemeds'), Course = require('../Models/regulationcoursemapds');
const { text, key, exact, plural, uniq, idsOf, rowsOf } = require('../services/staffGuard'), { inScope } = require('../services/academicCoordinatorScope');
const NUMBERS = [['l', 'Lecture hours'], ['t', 'Tutorial hours'], ['p', 'Practical hours'], ['s', 'Self study hours'], ['c', 'Credits']], TYPES = ['Any', 'Theory', 'Practical'], COURSE = 'academicyear regulation program programcode semester course coursecode coursetype deliverytype credit lecturehours tutorialhours practicalhours selfstudyhours teachingscheme teachingschemeid';
const LIVE = { status: { $not: /^inactive$/i } };
function clean(b = {}, others = []) {
  const value = { name: text(b.name), description: text(b.description), coursetype: TYPES.find(t => key(t) === key(b.coursetype || 'Any')) || '', active: /^no$/i.test(text(b.active)) ? 'No' : 'Yes' }, errors = {};
  if (!value.name) errors.name = 'Enter the scheme name'; else if (value.name.length > 80) errors.name = 'Use at most 80 letters'; else if (/^sample/i.test(value.name)) errors.name = 'This is a sample row. Enter the real data'; else if (others.some(o => key(o.name) === key(value.name))) errors.name = `${value.name} already exists`;
  if (value.description.length > 300) errors.description = 'Use at most 300 letters'; if (!value.coursetype) errors.coursetype = 'Choose Any, Theory or Practical';
  for (const [f, label] of NUMBERS) { const s = text(b[f]), v = s === '' ? (f === 'c' ? NaN : 0) : Number(s); value[f] = v; if (!(v >= 0 && v <= 60) || Math.abs(v * 4 - Math.round(v * 4)) > 1e-9) errors[f] = s === '' ? 'Enter the credits' : `${label}: enter 0 to 60, in steps of 0.25`; }
  if (!NUMBERS.some(([f]) => errors[f])) { if (!(value.l + value.t + value.p + value.s > 0)) errors.l = 'Enter at least one of L, T, P and S'; else if (value.coursetype === 'Practical' && !value.p) errors.p = 'A practical scheme needs practical hours'; else { const twin = others.find(o => o.coursetype === value.coursetype && NUMBERS.every(([f]) => Number(o[f] || 0) === value[f])); if (twin) errors.l = `${twin.name} already has the same L, T, P, S and C`; } }
  return { value, errors };
}
const code = s => ['l', 't', 'p', 's', 'c'].map(f => Number(s[f] || 0)).join('-'), patch = s => ({ teachingscheme: s.name, teachingschemeid: String(s._id), lecturehours: s.l, tutorialhours: s.t, practicalhours: s.p, selfstudyhours: s.s, credit: s.c });
const fits = (s, c) => s.coursetype === 'Any' || key(s.coursetype) === key(c.coursetype || 'Theory');

function attach(router, { run, fail, oid }) {
  const all = a => Scheme.find({ colid: a.colid }).sort({ name: 1 }).lean(), invalid = errors => { if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, { errors }); };
  const usedBy = (a, id) => Course.find({ colid: a.colid, teachingschemeid: String(id) }).select(COURSE).lean();
  const mine = (a, courses) => { if (courses.some(c => !inScope(a.scope, c))) throw fail('Courses of other programs use this scheme, so you cannot change it. Make a new scheme instead', 403); };
  router.get('/schemes', run(async (req, res, a) => {
    const [rows, use] = await Promise.all([all(a), Course.aggregate([{ $match: { colid: a.colid, teachingschemeid: { $nin: [null, ''] } } }, { $group: { _id: '$teachingschemeid', n: { $sum: 1 }, programs: { $addToSet: '$programcode' } } }])]), by = new Map(use.map(u => [u._id, u]));
    res.json({ rows: rows.map(s => ({ ...s, _id: String(s._id), code: code(s), courses: by.get(String(s._id))?.n || 0, programs: by.get(String(s._id))?.programs.length || 0 })) });
  }));
  router.post('/schemes/save', run(async (req, res, a) => {
    const rows = await all(a), old = req.body.id ? rows.find(r => String(r._id) === oid(req.body.id)) : null; if (req.body.id && !old) throw fail('This scheme was not found', 404);
    const { value, errors } = clean(req.body, rows.filter(r => r !== old)); invalid(errors); const doc = { ...value, uniquekey: key(value.name), user: a.email };
    if (!old) { await Scheme.create({ ...doc, colid: a.colid }); return res.json({ message: `${value.name} saved` }); }
    const courses = await usedBy(a, old._id); mine(a, courses); const wrong = courses.find(c => !fits(value, c)); if (wrong) invalid({ coursetype: `${wrong.course} uses this scheme and is a ${wrong.coursetype || 'Theory'} course` });
    await Scheme.updateOne({ _id: old._id, colid: a.colid }, { $set: doc }); if (courses.length) await Course.updateMany({ colid: a.colid, teachingschemeid: String(old._id) }, { $set: patch({ ...value, _id: old._id }) });
    res.json({ message: `${value.name} saved${courses.length ? `. ${plural(courses.length, 'course')} updated` : ''}` });
  }));
  router.post('/schemes/delete', run(async (req, res, a) => { const s = await Scheme.findOne({ _id: oid(req.body.id), colid: a.colid }).lean(); if (!s) throw fail('This scheme was not found', 404); const n = await Course.countDocuments({ colid: a.colid, teachingschemeid: String(s._id) }); if (n) throw fail(`${plural(n, 'course')} use this scheme. Remove it from them first, or set it to Inactive`, 409); await Scheme.deleteOne({ _id: s._id, colid: a.colid }); res.json({ message: `${s.name} deleted` }); }));
  async function check(a, raw) { const seen = await all(a); return rowsOf(raw).map((r, i) => { const { value, errors } = clean(r, seen), error = [...new Set(Object.values(errors))].join('. '); if (!error) seen.push(value); return { ...Object.fromEntries(Object.entries(value).map(([k, v]) => [k, Number.isNaN(v) ? '' : v])), rowNumber: Number(r.rowNumber) || i + 2, error }; }); }
  router.post('/schemes/upload-check', run(async (req, res, a) => res.json({ rows: await check(a, req.body.rows) })));
  router.post('/schemes/upload', run(async (req, res, a) => { const results = []; for (const { rowNumber, error, ...v } of await check(a, req.body.rows)) { let e = error; if (!e) try { await Scheme.create({ ...v, uniquekey: key(v.name), colid: a.colid, user: a.email }); } catch (x) { e = x.code === 11000 ? 'This scheme already exists' : 'Could not be saved. Try again.'; } results.push({ rowNumber, name: v.name, status: e ? 'Failed' : 'Saved', error: e }); } res.json({ results }); }));

  /* ---------- apply to courses, regulation wise ---------- */
  router.get('/schemes/regulations', run(async (req, res, a) => {
    const rows = await Course.aggregate([{ $match: { colid: a.colid, ...LIVE } }, { $group: { _id: { y: '$academicyear', r: '$regulation' }, n: { $sum: 1 } } }]); res.json({ rows: rows.map(x => ({ academicyear: text(x._id.y), regulation: text(x._id.r), courses: x.n })) });
  }));
  router.get('/schemes/courses', run(async (req, res, a) => {
    const q = { academicyear: text(req.query.academicyear), regulation: text(req.query.regulation) }; if (!q.academicyear || !q.regulation) throw fail('Choose the academic year and regulation');
    const rows = (await Course.find({ colid: a.colid, ...q, ...LIVE }).select(COURSE).sort({ program: 1, semester: 1, course: 1 }).limit(10000).lean()).filter(c => inScope(a.scope, c)); res.json({ rows: rows.map(c => ({ ...c, _id: String(c._id), coursetype: text(c.coursetype) || 'Theory', credit: Number(c.credit) || 0 })) });
  }));
  router.post('/schemes/apply', run(async (req, res, a) => {
    const ids = idsOf(req.body.courseids), courses = await Course.find({ colid: a.colid, _id: { $in: ids } }).select(COURSE).lean(); if (courses.length !== ids.length) throw fail('Some courses were not found. Refresh the page', 404); if (courses.some(c => !inScope(a.scope, c))) throw fail('A course is not open to you', 403);
    if (req.body.remove === true) { await Course.updateMany({ colid: a.colid, _id: { $in: ids } }, { $set: { teachingscheme: '', teachingschemeid: '', lecturehours: null, tutorialhours: null, practicalhours: null, selfstudyhours: null, user: a.email } }); return res.json({ message: `Scheme removed from ${plural(ids.length, 'course')}. The credits are kept` }); }
    const s = await Scheme.findOne({ _id: oid(req.body.schemeid), colid: a.colid }).lean(); if (!s) throw fail('Choose the teaching scheme', 404); if (s.active === 'No') throw fail(`${s.name} is inactive`, 409);
    const wrong = courses.filter(c => !fits(s, c)); if (wrong.length) throw fail(`${s.name} is only for ${s.coursetype} courses. Leave out ${uniq(wrong.map(c => c.course)).slice(0, 5).join(', ')}${wrong.length > 5 ? ` and ${wrong.length - 5} more` : ''}`, 409);
    await Course.updateMany({ colid: a.colid, _id: { $in: ids } }, { $set: { ...patch(s), user: a.email } }); res.json({ message: `${s.name} applied to ${plural(ids.length, 'course')}` });
  }));
  // One row for each course and scheme.
  async function checkApply(a, raw) {
    const [courses, schemes] = await Promise.all([Course.find({ colid: a.colid, ...LIVE }).select(COURSE).lean(), all(a)]), seen = new Map(), id = c => ['academicyear', 'regulation', 'programcode', 'semester', 'coursecode'].map(f => key(c[f])).join('|'), by = new Map(); for (const c of courses) by.set(id(c), [...(by.get(id(c)) || []), c]);
    return rowsOf(raw).map((r, i) => { const rowNumber = Number(r.rowNumber) || i + 2, list = by.get(id(r)) || [], s = schemes.find(x => key(x.name) === key(r.scheme)); let error = ''; if (/^sample/i.test(text(r.scheme))) error = 'This is a sample row. Enter the real data'; else if (!list.length) error = 'This course is not in the regulation course map'; else if (list.some(c => !inScope(a.scope, c))) error = 'This program is not open to you'; else if (!s) error = text(r.scheme) ? `${text(r.scheme)} is not a teaching scheme` : 'Enter the teaching scheme'; else if (s.active === 'No') error = `${s.name} is inactive`; else if (list.some(c => !fits(s, c))) error = `${s.name} is only for ${s.coursetype} courses`; else if (seen.has(id(r))) error = `Same course as row ${seen.get(id(r))}`; else seen.set(id(r), rowNumber); return { rowNumber, error, program: list[0]?.program || text(r.programcode), course: list[0]?.course || text(r.coursecode), scheme: s ? `${s.name} (${code(s)})` : text(r.scheme), list, s }; });
  }
  router.post('/schemes/apply/upload-check', run(async (req, res, a) => res.json({ rows: (await checkApply(a, req.body.rows)).map(({ list, s, ...r }) => r) })));
  router.post('/schemes/apply/upload', run(async (req, res, a) => { const results = []; for (const { list, s, ...r } of await checkApply(a, req.body.rows)) { if (!r.error) await Course.updateMany({ colid: a.colid, _id: { $in: list.map(c => c._id) } }, { $set: { ...patch(s), user: a.email } }); results.push({ rowNumber: r.rowNumber, course: r.course, scheme: r.scheme, status: r.error ? 'Failed' : 'Saved', error: r.error }); } res.json({ results }); }));

  // The figures of the Teaching scheme card: schemes in use, and how many courses on screen have one.
  async function summary(a, { academicyear, programcode, semester, regulation }) {
    const q = { colid: a.colid, academicyear, ...LIVE, ...(programcode ? { programcode: exact(programcode) } : {}), ...(regulation ? { regulation: exact(regulation) } : {}), ...(semester ? { semester: exact(semester) } : {}) };
    const [schemes, courses] = await Promise.all([all(a), Course.find(q).select('academicyear regulation programcode semester coursecode teachingschemeid').limit(10000).lean()]), mine = courses.filter(c => inScope(a.scope, c)), names = new Map(schemes.map(s => [String(s._id), s])), used = new Map();
    for (const c of mine) if (names.has(text(c.teachingschemeid))) used.set(text(c.teachingschemeid), (used.get(text(c.teachingschemeid)) || 0) + 1);
    return { schemes: schemes.length, active: schemes.filter(s => s.active !== 'No').length, courses: mine.length, applied: [...used.values()].reduce((n, v) => n + v, 0), top: [...used].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([id, n]) => ({ name: names.get(id).name, code: code(names.get(id)), courses: n })) };
  }
  return { summary };
}
module.exports = { attach, clean, code, fits };

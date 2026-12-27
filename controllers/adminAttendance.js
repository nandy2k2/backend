// Onboarding > Admin attendance and its report. Uses the login check, page check and lists of controllers/onboardingDesk.js.
const User = require('../Models/user'), { Batch, Slot, Attendance } = require('../Models/onboardingdeskds'), masters = require('../services/studentMasters'), A = require('../services/adminAttendance'), D = require('../services/onboardingDesk'), { locked } = require('../services/ledgerFromStructure');
const { text, key, uniq, semKey } = A;
module.exports = (router, { may, run, fail, stop, oid, list, rowsOf, exact, yearsOf, courseLists, scopeQ, STUDENT, by }) => {
  // Staff who can take a class: every active user except Student, All and Admin.
  const facultyOf = async colid => new Map((await User.find({ colid, role: { $not: /^\s*(student|all|admin)\s*$/i }, status: { $ne: 0 }, excluded: { $ne: 'Yes' } }).select('name email role').sort({ name: 1 }).lean()).filter(u => text(u.email) && text(u.role)).map(u => [key(u.email), { email: text(u.email), name: text(u.name) || text(u.email), role: text(u.role) }]));
  router.get('/attendance/options', may('attend', 'attendreport'), run(async (req, { colid }) => { const [m, years, faculty, ins] = await Promise.all([masters.load(colid), yearsOf(colid), facultyOf(colid), require('../Models/insdetails').findOne({ colid }).select('institutionname address logolink').lean()]); return { years, semesters: m.semesters, faculty: [...faculty.values()], types: A.TYPES, taught: A.TAUGHT, institution: ins || null, today: D.todayIndia() }; }));
  // Everything the form needs for one class.
  async function classLists(colid, q, years) {
    const p = years.find(y => key(y.academicyear) === key(q.academicyear) && key(y.programcode) === key(q.programcode)); if (!p) throw fail('This program was not found for the academic year', 400, { program: 'This program was not found for the academic year' });
    const term = semKey(q.semester), where = { colid, programcode: exact(q.programcode) }, inTerm = r => semKey(r.semester) === term;
    const [c, m, students, batches, slots] = await Promise.all([courseLists(colid, q), masters.load(colid), User.find({ ...where, ...STUDENT, academicyear: exact(q.academicyear) }).select('name regno rollno gender section semester photo').limit(5000).lean(), Batch.find(where).select('semester batch').lean(), Slot.find(where).select('semester timeslot from to').sort({ from: 1, to: 1 }).lean()]), here = students.filter(inTerm).sort((x, y) => masters.natural(text(x.rollno) || text(x.name), text(y.rollno) || text(y.name)));
    return { scope: { academicyear: p.academicyear, program: p.program, programcode: p.programcode, semester: m.semesters.find(s => semKey(s) === term) || text(q.semester) }, courses: c.courses, chapters: c.chapters, from: c.from, elsewhere: c.semesters, sections: uniq([...c.sections, ...here.map(s => text(s.section)).filter(Boolean)]).sort(masters.natural), students: here, batches: uniq(batches.filter(inTerm).map(b => b.batch)).sort(masters.natural), slots: slots.filter(inTerm).map(s => ({ timeslot: s.timeslot, from: s.from, to: s.to })) };
  }
  router.get('/attendance/class', may('attend'), run(async (req, a) => { const x = await classLists(a.colid, scopeQ(req.query), await yearsOf(a.colid)); return { ...x, students: x.students.map(s => ({ _id: String(s._id), name: text(s.name), regno: text(s.regno), rollno: text(s.rollno), gender: text(s.gender), section: text(s.section), photo: /^https?:\/\//i.test(s.photo || '') ? s.photo : '' })) }; }));
  // Who was in the batch the last time, so the others need not be left out again.
  router.get('/attendance/batch', may('attend'), run(async (req, a) => { const s = scopeQ(req.query), last = await Attendance.findOne({ colid: a.colid, academicyear: exact(s.academicyear), programcode: exact(s.programcode), semester: exact(s.semester), section: text(req.query.section), batch: exact(req.query.batch) }).sort({ date: -1, _id: -1 }).select('students.id date').lean(); return { date: last?.date || '', ids: last ? last.students.map(x => x.id) : [] }; }));

  const who = r => `${r.course} (${r.programcode}, semester ${r.semester}${r.section ? `, section ${r.section}` : ''}${r.batch ? `, ${r.batch}` : ''}) at ${r.timeslot}`;
  // A student cannot be in two classes at the same time. A faculty can only when the user says the classes are combined.
  function clash(v, others, combined) {
    const ids = new Set(v.students.map(s => s.id)), near = others.filter(o => A.overlaps(o, v));
    for (const o of near) { const s = o.students.find(z => ids.has(z.id)); if (s) return { students: `${s.name} already has attendance on this date: ${who(o)}${v.batch ? '. Mark students of another batch as "Not in batch".' : ''}` }; }
    const f = near.find(o => key(o.facultyemail) === key(v.facultyemail)); return f && !combined ? { combined: `${v.faculty} already has ${who(f)} on this date` } : null;
  }
  const sameDay = (colid, dates, id) => Attendance.find({ colid, date: { $in: dates }, ...(id ? { _id: { $ne: id } } : {}) }).select('date start end timeslot course programcode semester section batch facultyemail students.id students.name').lean();
  const save = (a, scope, value, old, combined) => locked(`${a.colid}|adminattendance|${value.date}`, async () => {
    const bad = clash(value, await sameDay(a.colid, [value.date], old?._id), combined); if (bad) throw fail(Object.values(bad)[0], 409, bad); const row = { ...scope, ...value, combined: !!combined, ...by(a) };
    row.uniquekey = [row.date, row.academicyear, row.programcode, row.semester, row.section, row.batch, row.start, row.end, row.coursecode].map(key).join('|');
    return old ? Attendance.updateOne({ _id: old._id, colid: a.colid }, { $set: row }) : Attendance.create({ colid: a.colid, ...row });
  });
  router.post('/attendance/save', may('attend'), run(async (req, a) => {
    const b = req.body || {}, old = b.id ? await Attendance.findOne({ _id: oid(b.id), colid: a.colid }).lean() : null; if (b.id && !old) throw fail('This attendance was not found. Refresh the page.', 404); if (list(b.marks).length > 3000) throw fail('There are too many students');
    const q = old || scopeQ(b), years = await yearsOf(a.colid), x = { ...await classLists(a.colid, q, old ? [...years, old] : years), faculty: await facultyOf(a.colid) }, { value, errors } = A.attendance(b, x, old); stop(errors);
    const scope = old ? { academicyear: old.academicyear, program: old.program, programcode: old.programcode, semester: old.semester } : x.scope; await save(a, scope, value, old, b.combined === true); return { message: `Attendance saved: ${value.present} present, ${value.absent} absent` };
  }));
  router.post('/attendance/delete', may('attend'), run(async (req, a) => { const ids = list(req.body?.ids); if (!ids.length || ids.length > 200) throw fail('Select 1 to 200 classes'); const r = await Attendance.deleteMany({ _id: { $in: ids.map(oid) }, colid: a.colid }); return { message: `Attendance of ${r.deletedCount} ${r.deletedCount === 1 ? 'class' : 'classes'} deleted` }; }));

  /* ---------- Excel: one row for each class, with the reg nos of the absent students ---------- */
  const nos = v => uniq(text(v).split(/[,;\n]/).map(text).filter(Boolean)), yes = v => /^(yes|y|true|1)$/i.test(text(v));
  async function prepare(a, raw) {
    const rows = rowsOf(raw), [years, faculty] = await Promise.all([yearsOf(a.colid), facultyOf(a.colid)]), cache = new Map(), out = [];
    for (const r of rows) {
      const o = { r, value: {}, scope: null, errors: {} }; out.push(o); let x;
      try { const q = scopeQ(r), k = Object.values(q).map(key).join('|'); if (!cache.has(k)) cache.set(k, await classLists(a.colid, q, years).catch(e => { if (!e.status) throw e; return { error: e.message }; })); x = cache.get(k); if (x.error) throw fail(x.error); } catch (e) { if (!e.status) throw e; o.errors.scope = e.message; continue; }
      const here = x.students.filter(s => key(s.section) === key(r.section)), byNo = new Map(here.map(s => [key(s.regno), String(s._id)])), absent = nos(r.absent), left = nos(r.left), lost = [...absent, ...left].filter(n => !byNo.has(key(n))), away = new Set(absent.map(n => byNo.get(key(n)))), out2 = new Set(left.map(n => byNo.get(key(n)))), both = absent.find(n => out2.has(byNo.get(key(n))));
      const from = text(r.timeslot).split(/\s*(?:-|–|\bto\b)\s*/i).map(A.clock), slot = from.length === 2 && from[0] && from[1] ? A.slotName(from[0], from[1]) : r.timeslot;
      const c = A.attendance({ ...r, timeslot: slot, marks: here.map(s => ({ id: String(s._id), state: out2.has(String(s._id)) ? 'N' : away.has(String(s._id)) ? 'A' : 'P' })) }, { ...x, faculty }); Object.assign(o, { value: c.value, scope: x.scope, errors: c.errors });
      if (lost.length) o.errors.absent = `Not in this section: ${lost.slice(0, 5).join(', ')}${lost.length > 5 ? ` and ${lost.length - 5} more` : ''}`; else if (both) o.errors.absent = `${both} is both absent and not in the batch`;
    }
    const saved = await sameDay(a.colid, uniq(out.filter(o => !Object.keys(o.errors).length).map(o => o.value.date))), taken = [];
    for (const o of out) { if (Object.keys(o.errors).length) continue; const v = { ...o.scope, ...o.value }, bad = clash(v, saved, yes(o.r.combined)) || clash(v, taken, yes(o.r.combined)); if (bad) o.errors.row = Object.values(bad)[0] + (bad.combined ? '. Write Yes in Combined class if this is right.' : ''); else taken.push(v); }
    return out.map(o => ({ ...o, error: Object.values(o.errors).join('. ') }));
  }
  const view = o => ({ rowNumber: o.r.rowNumber, academicyear: text(o.r.academicyear), programcode: text(o.r.programcode), semester: text(o.r.semester), section: text(o.r.section), type: o.value.type || text(o.r.type), date: o.value.date || text(o.r.date), batch: text(o.r.batch), coursecode: text(o.r.coursecode), chapter: text(o.r.chapter), facultyemail: text(o.r.facultyemail), timeslot: o.value.timeslot || text(o.r.timeslot), work: text(o.r.work), absent: text(o.r.absent), left: text(o.r.left), combined: text(o.r.combined), counts: o.error ? '' : `${o.value.present} of ${o.value.total}`, error: o.error });
  router.post('/attendance/upload/check', may('attend'), run(async (req, a) => ({ rows: (await prepare(a, req.body?.rows)).map(view) })));
  router.post('/attendance/upload', may('attend'), run(async (req, a) => { const results = []; for (const o of await prepare(a, req.body?.rows)) { let { error } = o; if (!error) try { await save(a, o.scope, o.value, null, yes(o.r.combined)); } catch (e) { if (!e.status && e.code !== 11000) console.error('Admin attendance', e); error = e.status ? e.message : 'Could not be saved. Try again.'; } results.push({ ...view(o), status: error ? 'Failed' : 'Saved', error }); } return { results }; }));

  /* ---------- report ---------- */
  const FILTERS = ['academicyear', 'programcode', 'semester', 'section', 'type', 'batch', 'coursecode', 'chapter', 'facultyemail', 'timeslot'];
  function where(colid, q) {
    const from = D.day(q.from), to = D.day(q.to); if (!from || !to) throw fail('Enter the from and to dates'); if (to < from) throw fail('To date must not be before From date'); if (D.daysBetween(from, to) > 800) throw fail('Choose at most two years');
    const w = { colid, date: { $gte: from, $lte: to } }; for (const f of FILTERS) if (typeof q[f] === 'string' && q[f]) w[f] = q[f]; if (/^\d{4}-\d{2}-\d{2}$/.test(q.date || '')) w.date.$eq = q.date; else if (/^\d{4}-\d{2}$/.test(q.month || '')) w.date.$regex = `^${q.month}-`; return w;
  }
  router.get('/attendance/sessions', may('attend', 'attendreport'), run(async (req, a) => { const rows = await Attendance.find(where(a.colid, req.query)).select('-students -uniquekey -__v').sort({ date: -1, start: -1 }).limit(10001).lean(); return { rows: rows.slice(0, 10000), more: rows.length > 10000 }; }));
  router.get('/attendance/one/:id', may('attend', 'attendreport'), run(async (req, a) => { const r = await Attendance.findOne({ _id: oid(req.params.id), colid: a.colid }).select('-uniquekey -__v').lean(); if (!r) throw fail('This attendance was not found. Refresh the page.', 404); return r; }));
  router.get('/attendance/students', may('attendreport'), run(async (req, a) => {
    const rows = await Attendance.aggregate([{ $match: where(a.colid, req.query) }, { $sort: { date: 1 } }, { $unwind: '$students' }, { $group: { _id: '$students.id', name: { $last: '$students.name' }, regno: { $last: '$students.regno' }, rollno: { $last: '$students.rollno' }, academicyear: { $last: '$academicyear' }, program: { $last: '$program' }, programcode: { $last: '$programcode' }, semester: { $last: '$semester' }, section: { $last: '$section' }, total: { $sum: 1 }, present: { $sum: { $cond: ['$students.present', 1, 0] } }, lastabsent: { $max: { $cond: ['$students.present', '', '$date'] } } } }, { $limit: 20001 }]).allowDiskUse(true);
    return { more: rows.length > 20000, rows: rows.slice(0, 20000).map(r => ({ ...r, absent: r.total - r.present, percent: Math.round(r.present / r.total * 1000) / 10 })).sort((x, y) => masters.natural(x.name, y.name)) };
  }));
  router.get('/attendance/student/:id', may('attendreport'), run(async (req, a) => { const id = oid(req.params.id), rows = await Attendance.find({ ...where(a.colid, req.query), 'students.id': id }).select({ date: 1, timeslot: 1, start: 1, type: 1, course: 1, coursecode: 1, chapter: 1, faculty: 1, batch: 1, students: { $elemMatch: { id } } }).sort({ date: -1, start: -1 }).limit(3000).lean(); return { rows: rows.map(({ students, ...r }) => ({ ...r, present: students[0].present })) }; }));
};

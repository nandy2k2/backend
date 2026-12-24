// Student promotion of Academic coordinator dashboard 2 (/api/v2/academic-coordinator-2/promotion). It changes the semester,
// and if asked the section and academic year, of the student users, like the original Student promotion page. Students whose
// admission was cancelled are left out unless they are included on purpose. Every promotion is kept and can be undone.
const User = require('../Models/user'), Refund = require('../Models/admissionrefundds'), Semester = require('../Models/semestermasterds'), Promotion = require('../Models/coordinatorpromotionds');
const { text, key, exact, natural, plural, uniq, rowsOf, canOpen } = require('../services/staffGuard'), { inScope } = require('../services/academicCoordinatorScope');
const PAGE = '/studentpromotion', MAX = 2000, STUDENT = { role: /^student$/i }, FIELDS = 'name regno rollno email phone academicyear regulation program programcode Major Minor IDC semester section status status1';
const isCancelled = u => /^admission cancelled$/i.test(text(u.status1)), validYear = v => { const m = /^(\d{4})-(\d{2})$/.exec(text(v)); return !!m && (Number(m[1]) + 1) % 100 === Number(m[2]); };
const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii'];
// The place of a semester in the order: 'Semester 3', '3' and 'III' are all 3. NaN when it cannot be told.
const rank = v => { const s = key(v), n = s.match(/\d+/); if (n) return Number(n[0]); const i = ROMAN.indexOf(s.replace(/^(semester|sem|year)\.?\s*/, '')); return i < 0 ? NaN : i + 1; };
const isLower = (from, to) => rank(to) < rank(from);
// What happens to one student. An empty section or academic year keeps the present one.
function plan(student, target, { semesters, includecancelled = false, allowlower = false }) {
  const from = { semester: text(student.semester), section: text(student.section), academicyear: text(student.academicyear) }, wanted = text(target.semester), semester = semesters.find(s => key(s) === key(wanted)), errors = {};
  if (!wanted) errors.semester = 'Choose the semester to promote to'; else if (!semester) errors.semester = `${wanted} is not in Semester master`;
  else if (key(semester) === key(from.semester)) errors.semester = `Already in semester ${from.semester}`; else if (isLower(from.semester, semester) && !allowlower) errors.semester = `${semester} is before the present semester ${from.semester}`;
  if (text(target.section).length > 50) errors.section = 'Use at most 50 letters for the section';
  if (text(target.academicyear) && !validYear(target.academicyear)) errors.academicyear = 'Write the academic year like 2027-28';
  if (student.cancelled && !includecancelled) errors.student = 'Admission is cancelled';
  return { from, to: { semester: semester || wanted, section: text(target.section) || from.section, academicyear: text(target.academicyear) || from.academicyear }, errors };
}
const same = (a, b) => ['semester', 'section', 'academicyear'].every(f => key(a[f]) === key(b[f]));

function attach(router, { run, fail, oid }) {
  const invalid = errors => { if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, { errors }); }, may = a => canOpen(a, [PAGE]);
  const need = async a => { if (!await may(a)) throw fail('You can look, but not promote. Ask your administrator to allow Student promotion in Menu access', 403); };
  const semestersOf = async colid => { const master = uniq((await Semester.find({ colid, status: { $not: /^inactive$/i } }).select('semester').lean()).map(s => s.semester)); return master.length ? master : uniq(await User.distinct('semester', { colid, ...STUDENT })); };
  // Cancelled as in the Cancelled students report: the flag on the student, or a record in Admission cancellation.
  async function marked(colid, users) {
    const regs = [...new Set(users.map(u => text(u.regno)).filter(Boolean))], refunds = regs.length ? await Refund.find({ colid, regno: { $in: regs } }).select('regno refunddate createdAt').lean() : [], by = new Map(); for (const r of refunds) by.set(text(r.regno), r.createdAt || r.refunddate || null);
    return users.map(u => { const cancelled = isCancelled(u) || by.has(text(u.regno)); return { ...u, cancelled, cancelledat: cancelled ? by.get(text(u.regno)) || null : null, inactive: !cancelled && Number(u.status) === 0 }; });
  }
  const view = u => ({ _id: String(u._id), ...Object.fromEntries(FIELDS.split(' ').filter(f => !/^status/.test(f)).map(f => [f, text(u[f])])), cancelled: u.cancelled, cancelledat: u.cancelledat, inactive: u.inactive });

  // Students and cancelled students of every academic year, program and semester the user may see.
  async function classesOf(a, match = {}) {
    const base = { colid: a.colid, ...STUDENT, ...match }, gone = { $regexMatch: { input: { $trim: { input: { $ifNull: ['$status1', ''] } } }, regex: '^admission cancelled$', options: 'i' } };
    const [groups, refunded] = await Promise.all([User.aggregate([{ $match: base }, { $group: { _id: { y: '$academicyear', c: '$programcode', s: '$semester' }, program: { $last: '$program' }, n: { $sum: 1 }, cancelled: { $sum: { $cond: [gone, 1, 0] } } } }]), Refund.distinct('regno', { colid: a.colid })]);
    const extra = refunded.length ? (await User.find({ ...base, regno: { $in: refunded } }).select('academicyear programcode semester status1').lean()).filter(u => !isCancelled(u)) : [], m = new Map(), id = (y, c, s) => [y, c, s].map(key).join('|');
    for (const g of groups) { const r = { academicyear: text(g._id.y), programcode: text(g._id.c), semester: text(g._id.s) }; if (!inScope(a.scope, r)) continue; const k = id(r.academicyear, r.programcode, r.semester), o = m.get(k) || { ...r, program: '', students: 0, cancelled: 0 }; o.program ||= text(g.program); o.students += g.n; o.cancelled += g.cancelled; m.set(k, o); }
    for (const u of extra) { const o = m.get(id(u.academicyear, u.programcode, u.semester)); if (o) o.cancelled++; }
    return [...m.values()].sort((x, y) => natural(y.academicyear, x.academicyear) || natural(x.program, y.program) || natural(x.semester, y.semester));
  }
  router.get('/promotion/options', run(async (req, res, a) => {
    const [classes, semesters, sections, canedit] = await Promise.all([classesOf(a), semestersOf(a.colid), User.distinct('section', { colid: a.colid, ...STUDENT }), may(a)]);
    res.json({ canedit, restricted: !!a.scope, semesters, sections: uniq(sections).filter(s => key(s) !== 'na'), classes });
  }));
  router.post('/promotion/students', run(async (req, res, a) => {
    const semester = text(req.body.semester), codes = uniq(Array.isArray(req.body.programcodes) ? req.body.programcodes : []), year = text(req.body.academicyear); if (!semester) throw fail('Choose the present semester'); if (!codes.length || codes.length > 100) throw fail('Choose 1 to 100 programs');
    const rows = await User.find({ colid: a.colid, ...STUDENT, semester: exact(semester), programcode: { $in: codes.map(exact) }, academicyear: year ? exact(year) : { $in: ['', null] } }).select(FIELDS).sort({ program: 1, section: 1, rollno: 1, name: 1 }).limit(MAX + 1).lean();
    if (rows.length > MAX) throw fail(`More than ${MAX} students. Choose fewer programs`); res.json({ rows: (await marked(a.colid, rows.filter(u => inScope(a.scope, u)))).map(view) });
  }));
  // Saves planned rows ({ student, from, to }). The record is written first, so a stopped promotion can still be undone.
  async function apply(a, rows, source, includecancelled) {
    const doc = await Promotion.create({ colid: a.colid, source, includecancelled, user: a.email, username: a.name, rows: rows.map(({ student: s, from, to }) => ({ studentid: s._id, name: text(s.name), regno: text(s.regno), program: text(s.program), programcode: text(s.programcode), cancelled: s.cancelled, from, to })) });
    // The present values are part of the match, so a student changed by someone else in between is not overwritten.
    const ops = rows.map(({ student: s, from, to }) => ({ updateOne: { filter: { _id: s._id, colid: a.colid, ...STUDENT, semester: s.semester, section: s.section ?? null, academicyear: s.academicyear ?? null }, update: { $set: { semester: to.semester, ...(key(to.section) === key(from.section) ? {} : { section: to.section }), ...(key(to.academicyear) === key(from.academicyear) ? {} : { academicyear: to.academicyear }) } } } }));
    const r = await User.bulkWrite(ops, { ordered: false }); if (r.matchedCount === rows.length) return { id: String(doc._id), missed: [] };
    const after = new Map((await User.find({ _id: { $in: rows.map(x => x.student._id) }, colid: a.colid }).select('semester section academicyear').lean()).map(u => [String(u._id), u])), missed = rows.filter(x => !after.has(String(x.student._id)) || !same(after.get(String(x.student._id)), x.to));
    const gone = new Set(missed.map(x => String(x.student._id))); if (missed.length === rows.length) await Promotion.deleteOne({ _id: doc._id }); else if (missed.length) await Promotion.updateOne({ _id: doc._id }, { $pull: { rows: { studentid: { $in: [...gone] } } } });
    return { id: missed.length === rows.length ? '' : String(doc._id), missed };
  }
  router.post('/promotion/save', run(async (req, res, a) => {
    await need(a); const b = req.body, sent = Array.isArray(b.students) ? b.students : []; if (!sent.length) throw fail('Select at least one student'); if (sent.length > MAX) throw fail(`Promote at most ${MAX} students at a time`);
    const seen = new Map(sent.map(s => [oid(s?.id), text(s?.semester)])), target = { semester: b.semester, section: b.section, academicyear: b.academicyear }, options = { semesters: await semestersOf(a.colid), includecancelled: b.includecancelled === true, allowlower: b.allowlower === true };
    const users = await marked(a.colid, await User.find({ colid: a.colid, ...STUDENT, _id: { $in: [...seen.keys()] } }).select(FIELDS).lean());
    if (users.length !== seen.size) throw fail('Some students were not found. Load the list again', 409); if (users.some(u => !inScope(a.scope, u))) throw fail('A student is not open to you in Programwise access', 403);
    const moved = users.filter(u => key(u.semester) !== key(seen.get(String(u._id)))); if (moved.length) throw fail(`${plural(moved.length, 'student has', 'students have')} been moved by someone else: ${moved.slice(0, 5).map(u => u.name).join(', ')}. Load the list again`, 409);
    const cancelled = users.filter(u => u.cancelled); if (cancelled.length && !options.includecancelled) throw fail(`${plural(cancelled.length, 'selected student has', 'selected students have')} a cancelled admission: ${cancelled.slice(0, 5).map(u => u.name).join(', ')}. Load the list again, or include cancelled students`, 409);
    const rows = users.map(student => ({ student, ...plan(student, target, options) })); for (const r of rows) invalid(r.errors);
    const { id, missed } = await apply(a, rows, 'Screen', options.includecancelled), n = rows.length - missed.length; if (!n) throw fail('Nobody was promoted, because the students were changed by someone else. Load the list again', 409);
    res.json({ id, promoted: n, cancelled: rows.filter(r => r.student.cancelled && !missed.includes(r)).length, missed: missed.map(r => ({ name: text(r.student.name), regno: text(r.student.regno) })), semester: rows[0].to.semester, message: `${plural(n, 'student')} promoted to semester ${rows[0].to.semester}` });
  }));

  /* ---------- promotions made: list, details, undo ---------- */
  const open = (a, d) => !a.scope || d.rows.every(r => inScope(a.scope, { programcode: r.programcode, semester: r.from.semester }));
  router.get('/promotion/history', run(async (req, res, a) => {
    const list = (await Promotion.find({ colid: a.colid }).sort({ createdAt: -1 }).limit(100).lean()).filter(d => open(a, d)), of = (d, f) => uniq(d.rows.map(f));
    res.json({ rows: list.map(d => ({ _id: String(d._id), at: d.createdAt, by: d.username || d.user, source: d.source, students: d.rows.length, cancelled: d.rows.filter(r => r.cancelled).length, programs: of(d, r => r.program || r.programcode), from: of(d, r => r.from.semester), to: of(d, r => r.to.semester), undoneat: d.undoneat || null, undoneby: d.undoneby || '', undonecount: d.undonecount || 0 })) });
  }));
  const one = async (a, id) => { const d = await Promotion.findOne({ _id: oid(id), colid: a.colid }).lean(); if (!d) throw fail('This promotion was not found', 404); if (!open(a, d)) throw fail('This promotion has students of other programs', 403); return d; };
  router.get('/promotion/detail', run(async (req, res, a) => { const d = await one(a, req.query.id); res.json({ rows: d.rows.map(r => ({ ...r, studentid: String(r.studentid) })) }); }));
  router.post('/promotion/undo', run(async (req, res, a) => {
    await need(a); const d = await one(a, req.body.id); if (d.undoneat) throw fail('This promotion is already undone', 409);
    const users = new Map((await User.find({ colid: a.colid, _id: { $in: d.rows.map(r => r.studentid) } }).select('semester section academicyear').lean()).map(u => [String(u._id), u])), back = d.rows.filter(r => users.has(String(r.studentid)) && same(users.get(String(r.studentid)), r.to));
    if (!back.length) throw fail('These students were changed after this promotion, so it cannot be undone', 409);
    const lock = await Promotion.updateOne({ _id: d._id, undoneat: null }, { $set: { undoneat: new Date(), undoneby: a.name || a.email, undonecount: back.length } }); if (!lock.modifiedCount) throw fail('This promotion is already undone', 409);
    await User.bulkWrite(back.map(r => { const u = users.get(String(r.studentid)), set = { semester: r.from.semester }; for (const f of ['section', 'academicyear']) if (key(r.from[f]) !== key(r.to[f])) set[f] = r.from[f] || ''; return { updateOne: { filter: { _id: u._id, colid: a.colid, semester: u.semester }, update: { $set: set } } }; }), { ordered: false });
    const left = d.rows.length - back.length; res.json({ message: `${plural(back.length, 'student')} moved back${left ? `. ${plural(left, 'student was', 'students were')} changed later and left as they are` : ''}` });
  }));

  /* ---------- Excel: one row for each student ---------- */
  async function check(a, raw) {
    const list = rowsOf(raw), semesters = await semestersOf(a.colid), regs = uniq(list.map(r => r.regno)), found = regs.length ? await marked(a.colid, await User.find({ colid: a.colid, ...STUDENT, regno: { $in: regs.map(exact) } }).select(FIELDS).lean()) : [], by = new Map(), used = new Set(); for (const u of found) by.set(key(u.regno), [...(by.get(key(u.regno)) || []), u]);
    return list.map((r, i) => {
      const regno = text(r.regno), match = by.get(key(regno)) || [], student = match[0], flag = key(r.includecancelled), include = flag === 'yes', out = { rowNumber: Number(r.rowNumber) || i + 2, regno, name: text(student?.name), present: text(student?.semester), semester: text(r.semester) }; let error = '';
      if (/^sample/i.test(regno)) error = 'This is a sample row. Enter the real data'; else if (!regno) error = 'Enter the reg no'; else if (used.has(key(regno))) error = 'This reg no is repeated in the file'; else if (!student) error = 'No student has this reg no'; else if (match.length > 1) error = 'Several students have this reg no'; else if (!inScope(a.scope, student)) error = 'This program is not open to you'; else if (flag && !['yes', 'no'].includes(flag)) error = 'Include cancelled must be Yes or No';
      used.add(key(regno)); if (error) return { ...out, error }; const p = plan(student, r, { semesters, includecancelled: include });
      return { ...out, error: [...new Set(Object.values(p.errors))].map(e => (e === 'Admission is cancelled' ? 'Admission is cancelled. Write Yes in Include Cancelled to promote anyway' : e)).join('. '), work: { student, from: p.from, to: p.to } };
    });
  }
  router.post('/promotion/upload-check', run(async (req, res, a) => { await need(a); res.json({ rows: (await check(a, req.body.rows)).map(({ work, ...r }) => r) }); }));
  router.post('/promotion/upload', run(async (req, res, a) => {
    await need(a); const rows = await check(a, req.body.rows), good = rows.filter(r => !r.error), missed = good.length ? new Set((await apply(a, good.map(r => r.work), 'Excel', good.some(r => r.work.student.cancelled))).missed.map(r => String(r.student._id))) : new Set();
    res.json({ results: rows.map(({ work, ...r }) => { const error = r.error || (missed.has(String(work.student._id)) ? 'Changed by someone else. Try again' : ''); return { ...r, status: error ? 'Failed' : 'Saved', error }; }) });
  }));

  // The figures of the Student promotion card: the class on screen, and the last promotion that is still in place.
  async function summary(a, { academicyear, programcode, semester }) {
    const match = { academicyear: exact(academicyear), ...(programcode ? { programcode: exact(programcode) } : {}), ...(semester ? { semester: exact(semester) } : {}) };
    const [classes, list] = await Promise.all([classesOf(a, match), Promotion.find({ colid: a.colid, undoneat: null, ...(programcode ? { 'rows.programcode': exact(programcode) } : {}) }).sort({ createdAt: -1 }).limit(20).lean()]);
    const by = new Map(), sum = f => classes.reduce((n, c) => n + c[f], 0), last = list.find(d => open(a, d));
    for (const c of classes) { const k = key(c.semester), o = by.get(k) || { semester: c.semester, students: 0 }; o.students += c.students; by.set(k, o); }
    return { students: sum('students'), cancelled: sum('cancelled'), programs: new Set(classes.map(c => key(c.programcode))).size, semesters: [...by.values()].sort((x, y) => natural(x.semester, y.semester)), last: last ? { at: last.createdAt, by: last.username || last.user, students: last.rows.length, to: uniq(last.rows.map(r => r.to.semester)) } : null };
  }
  return { summary };
}
module.exports = { attach, plan, rank, isLower, isCancelled, validYear };

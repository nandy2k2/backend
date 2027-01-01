// Electives of Academic coordinator dashboard 2 (/api/v2/academic-coordinator-2/electives). Programwise electives are the
// courses of the regulation course map with delivery type Elective; open electives are made here and offered to classes.
// Assignments are approved records of nepclassenrollmentds, the same as Elective Enrollment in the LMS menu, with the same fee.
const M = n => require(`../Models/${n}`);
const User = M('user'), CourseMap = M('regulationcoursemapds'), Enroll = M('nepclassenrollmentds'), Ledger = M('ledgerstud'), Refund = M('admissionrefundds'), Program = M('mprograms'), Semester = M('semestermasterds'), Roll = M('conductexamrollds');
const { Requirement } = M('electiveplanningds'), { OpenElective, OpenOffer, OpenLimit } = M('electivedeskds');
const fees = require('./nepclassenrollmentctlrds'), R = require('../services/electiveRules'), { text, key, exact, natural, plural, uniq, rowsOf, idsOf } = require('../services/staffGuard'), { inScope } = require('../services/academicCoordinatorScope');
const { approved, waiting, classKey, semKey, kindOf } = R, ACTIVE = { status: { $not: /^inactive$/i } }, STUDENT = { role: /^student$/i }, ELECTIVE = { deliverytype: /^elective$/i };
const PERSON = 'name regno rollno email phone photo academicyear regulation program programcode semester section status status1', MAXREPORT = 20000;
// Two people who assign at the same moment wait for each other, so a class or an elective never goes over its number.
const queue = new Map();
const locked = (colid, fn) => { const p = (queue.get(colid) || Promise.resolve()).then(fn), quiet = p.catch(() => {}); queue.set(colid, quiet); quiet.then(() => { if (queue.get(colid) === quiet) queue.delete(colid); }); return p; };

function attach(router, { run, fail, oid }) {
  const invalid = errors => { if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, { errors }); };
  const kindIn = v => { if (!['Programwise', 'Open'].includes(v)) throw fail('Choose programwise or open electives'); return v; };
  const see = (a, r) => { if (!inScope(a.scope, r)) throw fail('This program is not open to you in Programwise access', 403); };
  const isCancelled = u => /^admission cancelled$/i.test(text(u.status1));
  async function present(colid, users) { const regs = users.map(u => text(u.regno)).filter(Boolean), gone = new Set((regs.length ? await Refund.find({ colid, regno: { $in: regs } }).select('regno').lean() : []).map(r => text(r.regno))); return users.map(u => ({ ...u, out: isCancelled(u) || gone.has(text(u.regno)) ? 'cancelled' : Number(u.status) === 0 ? 'inactive' : '' })); }
  const person = u => ({ _id: String(u._id), ...Object.fromEntries(['name', 'regno', 'rollno', 'email', 'phone', 'photo', 'section', 'regulation'].map(f => [f, text(u[f])])) });
  const courseOf = c => ({ coursecode: text(c.coursecode), course: text(c.course), subject: text(c.subject), type: text(c.type), coursetype: text(c.coursetype), electivetype: text(c.electivetype), credit: Number(c.credit || 0), amount: Number(c.amount || 0) });

  /* ---------- one class with its electives, students and assignments ---------- */
  async function classOf(a, q) {
    const kind = kindIn(q.kind), at = { academicyear: text(q.academicyear), programcode: text(q.programcode), semester: text(q.semester), regulation: kind === 'Programwise' ? text(q.regulation) : '' };
    for (const [f, l] of [['academicyear', 'academic year'], ...(kind === 'Programwise' ? [['regulation', 'regulation']] : []), ['programcode', 'program'], ['semester', 'semester']]) if (!at[f]) throw fail(`Choose the ${l}`);
    see(a, { programcode: at.programcode, semester: at.semester });
    const q1 = { colid: a.colid, academicyear: exact(at.academicyear) }, here = { ...q1, programcode: exact(at.programcode) }, sem = semKey(at.semester), reg = r => kind === 'Open' || key(r.regulation) === key(at.regulation);
    const [mapRows, openRows, users, saved] = await Promise.all([CourseMap.find({ ...here, ...ACTIVE }).lean(), OpenElective.find(q1).lean(), User.find({ ...here, ...STUDENT }).select(PERSON).sort({ section: 1, rollno: 1, name: 1 }).lean(), Enroll.find(here).lean()]);
    const inClass = mapRows.filter(c => semKey(c.semester) === sem), electiveRows = inClass.filter(c => key(c.deliverytype) === 'elective'), mapped = new Set(electiveRows.map(c => key(c.coursecode))), openCodes = new Set(openRows.map(o => key(o.coursecode)));
    let list, limit;
    if (kind === 'Programwise') {
      list = [...new Map(electiveRows.filter(reg).map(c => [key(c.coursecode), courseOf(c)])).values()];
      limit = (await Requirement.find({ ...here, regulation: exact(at.regulation) }).lean()).find(r => semKey(r.semester) === sem)?.noofelectives;
    } else {
      const offers = new Set((await OpenOffer.find({ ...q1, classkey: classKey(at) }).lean()).map(o => String(o.electiveid)));
      list = openRows.filter(o => offers.has(String(o._id))).map(o => { const m = electiveRows.find(c => key(c.coursecode) === key(o.coursecode)); return { ...(m ? courseOf(m) : { type: '', subject: '', coursetype: '', amount: 0 }), coursecode: o.coursecode, course: o.course, electivetype: 'Open', credit: o.credits ?? m?.credit ?? 0, description: o.description, seats: o.seats || 0, closed: o.status === 'Inactive' }; });
      limit = (await OpenLimit.findOne({ colid: a.colid, academicyear: at.academicyear, classkey: classKey(at) }).lean())?.noofelectives;
    }
    const enrolled = saved.filter(e => semKey(e.semester) === sem && reg(e) && kindOf(e, mapped, openCodes) === kind && (approved(e) || waiting(e)));
    for (const e of enrolled) if (approved(e) && !list.some(c => key(c.coursecode) === key(e.coursecode))) list.push({ ...courseOf(e), credit: 0, amount: 0, closed: true, missing: true });
    list.sort((x, y) => natural(x.course, y.course));
    // Seats of an open elective are shared by every class it is offered to.
    const taken = new Map(); if (kind === 'Open' && list.length) for (const e of await Enroll.find({ ...q1, coursecode: { $in: list.map(c => exact(c.coursecode)) }, status: /^approved$/i }).select('coursecode electivekind programcode semester').lean()) if (e.electivekind !== 'Programwise') taken.set(key(e.coursecode), (taken.get(key(e.coursecode)) || 0) + 1);
    if (kind === 'Programwise') for (const e of enrolled.filter(approved)) taken.set(key(e.coursecode), (taken.get(key(e.coursecode)) || 0) + 1);
    // Students of the class now, and students assigned here who have moved on since then.
    const same = users.filter(u => semKey(u.semester) === sem), fits = same.filter(u => kind === 'Open' || !text(u.regulation) || key(u.regulation) === key(at.regulation)), marked = await present(a.colid, fits);
    const students = marked.filter(u => !u.out).map(person), known = new Set(students.map(s => key(s.regno))), moved = [...new Map(enrolled.filter(e => approved(e) && !known.has(key(e.regno))).map(e => [key(e.regno), e])).values()];
    const left = moved.length ? new Map((await User.find({ colid: a.colid, ...STUDENT, regno: { $in: moved.map(e => e.regno) } }).select(PERSON).lean()).map(u => [key(u.regno), u])) : new Map();
    for (const e of moved) { const u = left.get(key(e.regno)); students.push({ ...(u ? person(u) : { _id: `e${e._id}`, name: text(e.student), regno: text(e.regno), rollno: '', email: text(e.studentemail), phone: text(e.phone), photo: '', section: text(e.section), regulation: text(e.regulation) }), moved: true }); }
    const program = text(mapRows[0]?.program) || text(users[0]?.program) || at.programcode, spelling = kind === 'Programwise' ? electiveRows.filter(reg)[0] : null;
    return { kind, at: { ...at, program, ...(spelling ? { academicyear: text(spelling.academicyear), regulation: text(spelling.regulation), programcode: text(spelling.programcode), program: text(spelling.program), semester: text(spelling.semester) } : {}) }, electives: list, students, enrolled, limit: limit || 0, taken, users: same, mapRows: inClass,
      note: { cancelled: marked.filter(u => u.out === 'cancelled').length, inactive: marked.filter(u => u.out === 'inactive').length, otherregulation: same.length - fits.length, regulations: uniq(same.filter(u => !fits.includes(u)).map(u => u.regulation)), othersemesters: same.length ? [] : uniq(users.map(u => u.semester)) } };
  }
  const line = e => ({ _id: String(e._id), regno: text(e.regno), coursecode: text(e.coursecode), status: approved(e) ? 'Approved' : 'Applied', by: text(e.approvedby), at: e.approveddate || e.updatedAt || null });
  const boardOf = c => ({ at: c.at, kind: c.kind, limit: c.limit, electives: c.electives.map(x => ({ ...x, taken: c.taken.get(key(x.coursecode)) || 0 })), students: c.students, enrollments: c.enrolled.map(line), note: c.note });
  router.get('/electives/board', run(async (req, res, a) => res.json(boardOf(await classOf(a, req.query)))));

  // The elective cards inside a semester of the dashboard.
  router.get('/electives/class', run(async (req, res, a) => {
    const kinds = ['Programwise', 'Open'], parts = await Promise.all(kinds.map(kind => classOf(a, { ...req.query, kind })));
    res.json(Object.fromEntries(parts.map((c, i) => [kinds[i].toLowerCase(), { limit: c.limit, students: c.students.filter(s => !s.moved).length, electives: boardOf(c).electives.map(x => ({ ...x, here: c.enrolled.filter(e => approved(e) && key(e.coursecode) === key(x.coursecode)).length, waiting: c.enrolled.filter(e => waiting(e) && key(e.coursecode) === key(x.coursecode)).length })) }])));
  }));

  /* ---------- choices ---------- */
  router.get('/electives/options', run(async (req, res, a) => {
    const base = { colid: a.colid }, [courses, programs, people, semesters, offers, mapYears] = await Promise.all([
      CourseMap.find({ ...base, ...ACTIVE }).select('academicyear regulation program programcode semester deliverytype coursecode').lean(), Program.find(base).select('year program programcode').lean(),
      User.aggregate([{ $match: { ...base, ...STUDENT } }, { $group: { _id: { y: '$academicyear', c: '$programcode', s: '$semester' }, program: { $last: '$program' }, n: { $sum: 1 } } }]), Semester.find({ ...base, ...ACTIVE }).select('semester').lean(), OpenOffer.find(base).select('academicyear program programcode semester').lean(), OpenElective.distinct('academicyear', base)]);
    const classes = new Map(); for (const c of courses) { if (!inScope(a.scope, c)) continue; const k = [c.academicyear, c.regulation, c.programcode, semKey(c.semester)].map(key).join('|'), o = classes.get(k) || { academicyear: text(c.academicyear), regulation: text(c.regulation), program: text(c.program), programcode: text(c.programcode), semester: text(c.semester), codes: new Set() }; if (key(c.deliverytype) === 'elective') o.codes.add(key(c.coursecode)); classes.set(k, o); }
    const open = new Map(); for (const o of offers) { if (!inScope(a.scope, o)) continue; const k = `${key(o.academicyear)}|${classKey(o)}`, x = open.get(k) || { academicyear: text(o.academicyear), program: text(o.program), programcode: text(o.programcode), semester: text(o.semester), electives: 0 }; x.electives++; open.set(k, x); }
    // Programs of a year: Program master, course map and students together, each code once.
    const list = new Map(); for (const p of [...programs.map(p => ({ year: p.year, program: p.program, programcode: p.programcode })), ...courses.map(c => ({ year: c.academicyear, program: c.program, programcode: c.programcode })), ...people.map(p => ({ year: p._id.y, program: p.program, programcode: p._id.c }))]) { const r = { academicyear: text(p.year), program: text(p.program), programcode: text(p.programcode) }; if (!r.academicyear || !r.programcode || !inScope(a.scope, r)) continue; const k = `${key(r.academicyear)}|${key(r.programcode)}`; if (!list.has(k)) list.set(k, { ...r, program: r.program || r.programcode }); }
    const sems = new Map(); for (const s of [...semesters.map(s => s.semester), ...courses.map(c => c.semester), ...people.map(p => p._id.s)]) { const t = text(s); if (t && key(t) !== 'na' && !sems.has(semKey(t))) sems.set(semKey(t), t); }
    res.json({ classes: [...classes.values()].map(({ codes, ...c }) => ({ ...c, electives: codes.size })).sort((x, y) => natural(x.program, y.program) || natural(x.semester, y.semester)), open: [...open.values()].sort((x, y) => natural(x.program, y.program) || natural(x.semester, y.semester)), programs: [...list.values()].sort((x, y) => natural(x.program, y.program)), semesters: [...sems.values()].sort(natural), years: uniq([...[...list.values()].map(p => p.academicyear), ...mapYears]).reverse(), restricted: !!a.scope });
  }));

  /* ---------- number of electives of a class ---------- */
  router.post('/electives/limit', run(async (req, res, a) => {
    const error = R.limitError(req.body.noofelectives); if (error) throw fail(error, 400, { errors: { noofelectives: error } });
    const n = Number(text(req.body.noofelectives)), c = await classOf(a, req.body), open = c.electives.filter(x => !x.closed).length; if (!open) throw fail('This class has no electives yet'); if (n > open) throw fail(`Only ${plural(open, 'elective')} ${open === 1 ? 'is' : 'are'} offered to this class`, 400, { errors: { noofelectives: `At most ${open}` } });
    if (c.kind === 'Open') await OpenLimit.findOneAndUpdate({ colid: a.colid, academicyear: c.at.academicyear, classkey: classKey(c.at) }, { $set: { noofelectives: n, user: a.email } }, { upsert: true });
    else { const same = (await Requirement.find({ colid: a.colid, academicyear: exact(c.at.academicyear), regulation: exact(c.at.regulation), programcode: exact(c.at.programcode) }).lean()).find(r => semKey(r.semester) === semKey(c.at.semester)); if (same) await Requirement.updateOne({ _id: same._id, colid: a.colid }, { $set: { noofelectives: n } }); else await Requirement.create({ colid: a.colid, ...Object.fromEntries(['academicyear', 'regulation', 'program', 'programcode', 'semester'].map(f => [f, c.at[f]])), noofelectives: n }); }
    const over = c.students.filter(s => c.enrolled.filter(e => approved(e) && key(e.regno) === key(s.regno)).length > n).length;
    res.json({ limit: n, message: `Each student takes ${plural(n, 'elective')}.${over ? ` ${plural(over, 'student already has', 'students already have')} more.` : ''}` });
  }));

  /* ---------- assign, change and delete ---------- */
  const mineOf = (c, regno) => c.enrolled.filter(e => key(e.regno) === key(regno));
  // Semesters in which a student already took an open elective. The same semester of another year is a repeat and allowed.
  async function earlierOf(a, c, pairs) {
    if (c.kind !== 'Open' || !pairs.length) return () => ''; const rows = await Enroll.find({ colid: a.colid, regno: { $in: [...new Set(pairs.map(p => text(p.regno)).filter(Boolean))] }, coursecode: { $in: uniq(pairs.map(p => p.coursecode)).map(exact) }, status: /^approved$/i }).select('regno coursecode semester').lean();
    return (regno, code) => text(rows.find(r => key(r.regno) === key(regno) && key(r.coursecode) === key(code) && semKey(r.semester) !== semKey(c.at.semester))?.semester);
  }
  function check(c, regno, code, earlier, replacing) { const student = c.students.find(s => !s.moved && key(s.regno) === key(regno)), elective = c.electives.find(x => key(x.coursecode) === key(code)); return { student, elective, error: R.refusal({ student, elective, mine: mineOf(c, regno), limit: c.limit, taken: c.taken.get(key(code)) || 0, earlier: earlier(regno, code), replacing }) }; }
  const count = (c, code, n) => c.taken.set(key(code), Math.max(0, (c.taken.get(key(code)) || 0) + n));
  const note = (c, e) => { c.enrolled = [...c.enrolled.filter(x => String(x._id) !== String(e._id)), e]; count(c, e.coursecode, 1); };
  async function save(a, c, { student, elective }) {
    const u = c.users.find(x => String(x._id) === student._id) || {}, regulation = c.at.regulation || text(u.regulation) || text(c.mapRows[0]?.regulation); if (!regulation) throw fail('The student has no regulation. Add it in the student record first');
    const place = { academicyear: c.at.academicyear, regulation, programcode: c.kind === 'Open' ? text(u.programcode) || c.at.programcode : c.at.programcode, semester: c.kind === 'Open' ? text(u.semester) || c.at.semester : c.at.semester, coursecode: elective.coursecode, regno: student.regno };
    const doc = { ...place, program: c.at.program, course: elective.course, subject: elective.subject, type: elective.type, student: student.name || student.regno, studentemail: key(student.email), phone: student.phone, section: student.section, status: 'Approved', approvedby: a.email, approveddate: new Date(), user: a.email, electivekind: c.kind };
    const asked = mineOf(c, student.regno).find(e => key(e.coursecode) === key(elective.coursecode)), e = await Enroll.findOneAndUpdate(asked ? { _id: asked._id, colid: a.colid } : { colid: a.colid, ...place }, { $set: doc }, { new: true, upsert: !asked, runValidators: true, setDefaultsOnInsert: true }).lean(); if (!e) throw fail('The list has changed. Load it again', 409);
    note(c, e); let warning = ''; try { if (await fees.ensureElectiveLedger({ ...doc, colid: a.colid }, a.email)) e.fee = true; } catch (x) { console.error('Elective fee', x); warning = 'assigned, but the elective fee could not be added to the ledger'; }
    return { e, warning };
  }
  const feeOf = e => ({ colid: e.colid, academicyear: e.academicyear, regulation: e.regulation, programcode: e.programcode, semester: e.semester, regno: e.regno, feegroup: 'Elective', feeitem: fees.electiveFeeItem(e) }), settled = f => Number(f.paid || 0) > 0 || Number(f.concession || 0) > 0 || Number(f.Latefinepaid || 0) > 0;
  // The unpaid fee of a given-up elective goes too. Anything paid or with a concession stays for the accounts office.
  async function dropFee(e) { const f = await Ledger.findOne(feeOf(e)).lean(); if (!f) return ''; if (settled(f)) return 'kept'; await Ledger.deleteOne({ _id: f._id, colid: e.colid }); return 'dropped'; }
  const owned = async (a, ids) => { const rows = await Enroll.find({ colid: a.colid, _id: { $in: ids } }).lean(); if (rows.length !== ids.length) throw fail('Some assignments were not found. Load the list again', 409); rows.forEach(r => see(a, r)); return rows; };

  router.post('/electives/assign', run(async (req, res, a) => {
    const regnos = uniq(Array.isArray(req.body.regnos) ? req.body.regnos : []), code = text(req.body.coursecode); if (!regnos.length || regnos.length > 500) throw fail('Select 1 to 500 students'); if (!code) throw fail('Choose the elective');
    res.json(await locked(a.colid, async () => {
      const c = await classOf(a, req.body), earlier = await earlierOf(a, c, regnos.map(regno => ({ regno, coursecode: code }))), saved = [], failed = [], warnings = [];
      for (const regno of regnos) { const x = check(c, regno, code, earlier), name = x.student?.name || regno; if (x.error) { failed.push({ regno, name, reason: x.error }); continue; } try { const r = await save(a, c, x); saved.push(r.e); if (r.warning) warnings.push(`${name}: ${r.warning}`); } catch (e) { failed.push({ regno, name, reason: e.status || e.code === 11000 ? (e.code === 11000 ? 'Already saved by someone else' : e.message) : 'Could not be saved. Try again' }); } }
      const course = c.electives.find(x => key(x.coursecode) === key(code))?.course || code, fee = saved.filter(e => e.fee).length;
      return { board: boardOf(c), saved: saved.length, failed, warnings, message: saved.length ? `${saved.length === 1 ? saved[0].student : plural(saved.length, 'student')} assigned to ${course}.${fee ? ` Elective fee added for ${fee}.` : ''}` : '' };
    }));
  }));
  router.post('/electives/change', run(async (req, res, a) => {
    const id = oid(req.body.id), code = text(req.body.coursecode); if (!code) throw fail('Choose the new elective');
    res.json(await locked(a.colid, async () => {
      const [old] = await owned(a, [id]), c = await classOf(a, req.body); if (!c.enrolled.some(e => String(e._id) === id)) throw fail('This assignment is not in this class. Load it again', 409); if (!approved(old)) throw fail('Only an assigned elective can be changed');
      const x = check(c, old.regno, code, await earlierOf(a, c, [{ regno: old.regno, coursecode: code }]), id); if (x.error) throw fail(x.error);
      // The new elective is saved first, so the student is never left without one.
      const r = await save(a, c, x), fee = await dropFee(old); await Enroll.deleteOne({ _id: id, colid: a.colid }); c.enrolled = c.enrolled.filter(e => String(e._id) !== id); count(c, old.coursecode, -1);
      return { board: boardOf(c), message: `${old.student} changed from ${old.course} to ${x.elective.course}.${fee === 'kept' ? ` The fee paid for ${old.course} stays in the ledger.` : ''}${r.warning ? ` It was ${r.warning}.` : ''}` };
    }));
  }));
  // What else a student has for these electives, shown before deleting or changing.
  router.post('/electives/linked', run(async (req, res, a) => {
    const rows = await owned(a, idsOf(req.body.ids)), out = { paid: [], unpaid: 0, exams: [] };
    for (const e of rows) { const [f, roll] = await Promise.all([Ledger.findOne(feeOf(e)).lean(), Roll.findOne({ colid: a.colid, regno: e.regno, coursecode: e.coursecode, academicyear: e.academicyear }).select('exam').lean()]); if (f && settled(f)) out.paid.push({ name: e.student, course: e.course, paid: Number(f.paid || 0) }); else if (f) out.unpaid++; if (roll) out.exams.push({ name: e.student, course: e.course, exam: text(roll.exam) }); }
    res.json(out);
  }));
  router.post('/electives/delete', run(async (req, res, a) => {
    const ids = idsOf(req.body.ids);
    res.json(await locked(a.colid, async () => {
      const rows = await owned(a, ids); let kept = 0, dropped = 0; for (const e of rows) { const f = await dropFee(e); if (f === 'kept') kept++; if (f === 'dropped') dropped++; await Enroll.deleteOne({ _id: e._id, colid: a.colid }); }
      return { message: `${rows.length === 1 ? `${rows[0].course} deleted for ${rows[0].student}` : `${rows.length} assignments deleted`}.${dropped ? ` Unpaid elective fee removed for ${dropped}.` : ''}${kept ? ` ${plural(kept, 'paid fee stays', 'paid fees stay')} in the ledger.` : ''}` };
    }));
  }));
  // Excel: one row for each student and elective. Rows are checked in order, so a row can use up the last place.
  async function uploadRows(a, body, write) {
    const rows = rowsOf(body.rows), c = await classOf(a, body), pairs = rows.map(r => ({ regno: text(r.regno), coursecode: text(r.coursecode) })), earlier = await earlierOf(a, c, pairs), out = [];
    for (const [i, p] of pairs.entries()) {
      const r = { rowNumber: Number(rows[i].rowNumber) || i + 2, ...p, name: '', course: '' }, x = check(c, p.regno, p.coursecode, earlier); Object.assign(r, { name: x.student?.name || '', course: x.elective?.course || '' });
      let error = !p.regno ? 'Enter the reg no' : /^sample/i.test(p.regno) ? 'This is the sample row. Enter the real reg no' : !p.coursecode ? 'Enter the elective code' : x.error, warning = '';
      if (!error) { if (write) { try { warning = (await save(a, c, x)).warning; } catch (e) { error = e.status ? e.message : 'Could not be saved'; } } else note(c, { _id: `row${i}`, regno: p.regno, coursecode: p.coursecode, status: 'Approved' }); }
      out.push(write ? { ...r, status: error ? 'Failed' : 'Saved', error: error || warning } : { ...r, error });
    }
    return out;
  }
  router.post('/electives/upload-check', run(async (req, res, a) => res.json({ rows: await uploadRows(a, req.body, false) })));
  router.post('/electives/upload', run(async (req, res, a) => res.json({ results: await locked(a.colid, () => uploadRows(a, req.body, true)) })));

  /* ---------- open electives ---------- */
  const assignedOpen = async (a, e) => (await Enroll.find({ colid: a.colid, academicyear: exact(e.academicyear), coursecode: exact(e.coursecode), status: /^(approved|applied|submitted)$/i }).select('programcode semester electivekind status').lean()).filter(x => x.electivekind !== 'Programwise');
  router.get('/electives/open', run(async (req, res, a) => {
    const year = text(req.query.academicyear); if (!year) throw fail('Choose an academic year'); const q = { colid: a.colid, academicyear: exact(year) }, [rows, offers] = await Promise.all([OpenElective.find(q).sort({ course: 1 }).lean(), OpenOffer.find(q).lean()]);
    const used = rows.length ? (await Enroll.find({ ...q, coursecode: { $in: rows.map(r => exact(r.coursecode)) }, status: /^approved$/i }).select('coursecode programcode semester electivekind').lean()).filter(e => e.electivekind !== 'Programwise') : [], limits = new Map((await OpenLimit.find(q).lean()).map(l => [l.classkey, l.noofelectives]));
    res.json({ rows: rows.map(r => { const mine = used.filter(e => key(e.coursecode) === key(r.coursecode)); return { _id: String(r._id), academicyear: r.academicyear, course: r.course, coursecode: r.coursecode, description: r.description, credits: r.credits ?? '', seats: r.seats ?? '', status: r.status, assigned: mine.length, offers: offers.filter(o => String(o.electiveid) === String(r._id)).map(o => ({ _id: String(o._id), program: o.program, programcode: o.programcode, semester: o.semester, limit: limits.get(o.classkey) || 0, assigned: mine.filter(e => classKey(e) === o.classkey).length, mine: inScope(a.scope, o) })).sort((x, y) => natural(x.program, y.program) || natural(x.semester, y.semester)) }; }) });
  }));
  async function keepOpen(a, value, id) {
    const twin = await OpenElective.findOne({ colid: a.colid, academicyear: value.academicyear, codekey: key(value.coursecode), ...(id ? { _id: { $ne: id } } : {}) }).lean(); if (twin) invalid({ coursecode: `${twin.course} already uses this code in ${value.academicyear}` });
    const doc = { ...value, codekey: key(value.coursecode), user: a.email }, clear = Object.fromEntries(['credits', 'seats'].filter(f => value[f] === undefined).map(f => [f, 1]));
    if (!id) return OpenElective.create({ ...doc, colid: a.colid });
    const old = await OpenElective.findOne({ _id: id, colid: a.colid }).lean(); if (!old) throw fail('This elective was not found', 404); const used = await assignedOpen(a, old), full = used.filter(approved).length;
    if (used.length && key(old.coursecode) !== key(value.coursecode)) invalid({ coursecode: `${plural(used.length, 'student has', 'students have')} this elective, so the code cannot change` }); if (key(old.academicyear) !== key(value.academicyear) && (used.length || await OpenOffer.exists({ electiveid: id, colid: a.colid }))) invalid({ academicyear: 'It is already offered to classes, so the year cannot change' });
    if (value.seats && value.seats < full) invalid({ seats: `${plural(full, 'student is', 'students are')} already assigned` });
    await OpenElective.updateOne({ _id: id, colid: a.colid }, { $set: doc, ...(Object.keys(clear).length ? { $unset: clear } : {}) }, { runValidators: true }); if (used.length && old.course !== value.course) await Enroll.updateMany({ colid: a.colid, academicyear: old.academicyear, coursecode: old.coursecode, electivekind: 'Open' }, { $set: { course: value.course } });
  }
  router.post('/electives/open/save', run(async (req, res, a) => { const { value, errors } = R.cleanOpen(req.body); invalid(errors); await keepOpen(a, value, req.body.id ? oid(req.body.id) : ''); res.json({ message: `${value.course} saved` }); }));
  router.post('/electives/open/delete', run(async (req, res, a) => {
    const e = await OpenElective.findOne({ _id: oid(req.body.id), colid: a.colid }).lean(); if (!e) throw fail('This elective was not found', 404); const n = (await assignedOpen(a, e)).length; if (n) throw fail(`${plural(n, 'student has', 'students have')} ${e.course}. Delete those assignments first, or make the elective inactive`, 409);
    if (a.scope && (await OpenOffer.find({ electiveid: e._id, colid: a.colid }).lean()).some(o => !inScope(a.scope, o))) throw fail('It is offered to programs that are not open to you', 403); await OpenOffer.deleteMany({ electiveid: e._id, colid: a.colid }); await OpenElective.deleteOne({ _id: e._id, colid: a.colid }); res.json({ message: `${e.course} deleted` });
  }));
  async function openRows(a, body, write) {
    const seen = new Map(), out = []; for (const [i, raw] of rowsOf(body.rows).entries()) { const rowNumber = Number(raw.rowNumber) || i + 2, { value, errors } = R.cleanOpen(raw), k = `${key(value.academicyear)}|${key(value.coursecode)}`; let error = Object.values(errors)[0] || (seen.has(k) ? `The same code is already in row ${seen.get(k)}` : ''), status = 'Saved'; if (!seen.has(k)) seen.set(k, rowNumber);
      const old = error ? null : await OpenElective.findOne({ colid: a.colid, academicyear: value.academicyear, codekey: key(value.coursecode) }).lean(), full = old && value.seats ? (await assignedOpen(a, old)).filter(approved).length : 0; if (!error && value.seats && value.seats < full) error = `${plural(full, 'student is', 'students are')} already assigned`;
      if (!error && write) try { await keepOpen(a, value, old ? String(old._id) : ''); if (old) status = 'Updated'; } catch (e) { error = e.status ? e.message : 'Could not be saved'; }
      out.push({ ...value, rowNumber, error, ...(write ? { status: error ? 'Failed' : status } : { warning: old && !error ? 'Already there. It will be updated' : '' }) }); } return out;
  }
  router.post('/electives/open/upload-check', run(async (req, res, a) => res.json({ rows: await openRows(a, req.body, false) })));
  router.post('/electives/open/upload', run(async (req, res, a) => res.json({ results: await openRows(a, req.body, true) })));

  /* ---------- where an open elective is offered ---------- */
  async function offerError(a, e, c) {
    if (!inScope(a.scope, c)) return 'This program is not open to you in Programwise access'; if (await OpenOffer.exists({ colid: a.colid, electiveid: e._id, classkey: classKey(c) })) return 'Already offered to this class';
    const own = (await CourseMap.find({ colid: a.colid, academicyear: exact(c.academicyear), programcode: exact(c.programcode), coursecode: exact(e.coursecode), ...ACTIVE }).select('semester deliverytype electivetype').lean()).find(m => semKey(m.semester) === semKey(c.semester) && !(key(m.deliverytype) === 'elective' && key(m.electivetype) === 'open')); return own ? `${e.coursecode} is already a course of this program in this semester` : '';
  }
  async function placesOf(a, year) { const q = { colid: a.colid }, y = exact(year), [p, c, u, s, cs, us] = await Promise.all([Program.find({ ...q, year: y }).select('program programcode').lean(), CourseMap.find({ ...q, academicyear: y }).select('program programcode').lean(), User.find({ ...q, ...STUDENT, academicyear: y }).select('program programcode').lean(), Semester.distinct('semester', q), CourseMap.distinct('semester', q), User.distinct('semester', { ...q, ...STUDENT })]); const by = new Map(); for (const r of [...p, ...c, ...u]) if (text(r.programcode) && !by.has(key(r.programcode))) by.set(key(r.programcode), { programcode: text(r.programcode), program: text(r.program) || text(r.programcode) }); const sem = new Map(); for (const v of [...s, ...cs, ...us]) if (text(v) && !sem.has(semKey(v))) sem.set(semKey(v), text(v)); return { program: v => by.get(key(v)), semester: v => (text(v) ? sem.get(semKey(v)) : undefined) }; }
  const addOffer = (a, e, c) => OpenOffer.create({ colid: a.colid, electiveid: e._id, academicyear: e.academicyear, program: c.program, programcode: c.programcode, semester: c.semester, classkey: classKey(c), user: a.email });
  router.post('/electives/open/offer', run(async (req, res, a) => {
    const b = req.body, e = await OpenElective.findOne({ _id: oid(b.id), colid: a.colid }).lean(); if (!e) throw fail('This elective was not found', 404); const codes = uniq(Array.isArray(b.programcodes) ? b.programcodes : []), semesters = uniq(Array.isArray(b.semesters) ? b.semesters : []), errors = {};
    if (!codes.length) errors.programcodes = 'Choose at least one program'; if (!semesters.length) errors.semesters = 'Choose at least one semester'; invalid(errors); if (codes.length * semesters.length > 500) throw fail('Choose at most 500 classes at a time');
    const places = await placesOf(a, e.academicyear), skipped = []; let saved = 0;
    for (const code of codes) for (const s of semesters) { const p = places.program(code), semester = places.semester(s), c = { ...p, academicyear: e.academicyear, semester }, label = `${p?.program || code}, semester ${s}`, error = !p ? `Not a program of ${e.academicyear}` : !semester ? 'Not in Semester master' : await offerError(a, e, c); if (error) { skipped.push({ name: label, reason: error }); continue; } try { await addOffer(a, e, c); saved++; } catch (x) { if (x.code !== 11000) throw x; skipped.push({ name: label, reason: 'Already offered to this class' }); } }
    if (!saved) throw fail(skipped.length === 1 ? `${skipped[0].name}: ${skipped[0].reason}` : `Nothing was added. ${skipped[0].name}: ${skipped[0].reason}`, 400, { skipped }); res.json({ saved, skipped, message: `${e.course} offered to ${plural(saved, 'class', 'classes')}.${skipped.length ? ` ${skipped.length} left out.` : ''}` });
  }));
  router.post('/electives/open/offer-delete', run(async (req, res, a) => {
    const ids = idsOf(req.body.ids), rows = await OpenOffer.find({ colid: a.colid, _id: { $in: ids } }).lean(); if (rows.length !== ids.length) throw fail('Some classes were not found. Load the list again', 409); rows.forEach(r => see(a, r));
    for (const r of rows) { const e = await OpenElective.findOne({ _id: r.electiveid, colid: a.colid }).lean(), n = e ? (await assignedOpen(a, e)).filter(x => classKey(x) === r.classkey).length : 0; if (n) throw fail(`${plural(n, 'student of', 'students of')} ${r.program}, semester ${r.semester} ${n === 1 ? 'has' : 'have'} ${e.course}. Delete those assignments first`, 409); }
    await OpenOffer.deleteMany({ colid: a.colid, _id: { $in: ids } }); res.json({ message: `Taken away from ${plural(rows.length, 'class', 'classes')}` });
  }));
  async function offerRows(a, body, write) {
    const places = new Map(), seen = new Map(), out = [];
    for (const [i, raw] of rowsOf(body.rows).entries()) { const r = { rowNumber: Number(raw.rowNumber) || i + 2, ...Object.fromEntries(['academicyear', 'coursecode', 'programcode', 'semester'].map(f => [f, text(raw[f])])), course: '', program: '' }; let error = '', e, c; const blank = [['academicyear', 'academic year'], ['coursecode', 'course code'], ['programcode', 'program code'], ['semester', 'semester']].find(([f]) => !r[f]);
      if (blank) error = `Enter the ${blank[1]}`; else if (/^sample/i.test(r.coursecode)) error = 'This is the sample row. Enter the real code'; else { e = await OpenElective.findOne({ colid: a.colid, academicyear: exact(r.academicyear), codekey: key(r.coursecode) }).lean(); if (!e) error = `No open elective ${r.coursecode} in ${r.academicyear}`; }
      if (!error) { r.course = e.course; if (!places.has(key(r.academicyear))) places.set(key(r.academicyear), await placesOf(a, r.academicyear)); const P = places.get(key(r.academicyear)), p = P.program(r.programcode), semester = P.semester(r.semester), k = `${e._id}|${classKey(r)}`; if (!p) error = `${r.programcode} is not a program of ${r.academicyear}`; else if (!semester) error = `Semester ${r.semester} is not in Semester master`; else if (seen.has(k)) error = `The same class is already in row ${seen.get(k)}`; else { seen.set(k, r.rowNumber); r.program = p.program; c = { ...p, academicyear: e.academicyear, semester }; error = await offerError(a, e, c); } }
      if (!error && write) try { await addOffer(a, e, c); } catch { error = 'Could not be saved'; } out.push({ ...r, error, ...(write ? { status: error ? 'Failed' : 'Saved' } : {}) }); } return out;
  }
  router.post('/electives/offers/upload-check', run(async (req, res, a) => res.json({ rows: await offerRows(a, req.body, false) })));
  router.post('/electives/offers/upload', run(async (req, res, a) => res.json({ results: await offerRows(a, req.body, true) })));

  /* ---------- reports ---------- */
  router.get('/electives/report', run(async (req, res, a) => {
    const kind = kindIn(req.query.kind), year = text(req.query.academicyear); if (!year) throw fail('Choose an academic year'); const q = { colid: a.colid, academicyear: exact(year) }, id = r => (kind === 'Open' ? classKey(r) : `${key(r.regulation)}|${classKey(r)}`);
    const [courses, open, offers, saved, needs, openNeeds] = await Promise.all([CourseMap.find({ ...q, ...ACTIVE, ...ELECTIVE }).lean(), OpenElective.find(q).lean(), OpenOffer.find(q).lean(), Enroll.find(q).lean(), Requirement.find(q).lean(), OpenLimit.find(q).lean()]);
    const mapped = new Set(courses.map(c => `${classKey(c)}|${key(c.coursecode)}`)), openCodes = new Map(open.map(o => [key(o.coursecode), o])), byId = new Map(open.map(o => [String(o._id), o])), classes = new Map(), at = r => { const k = id(r); if (!classes.has(k)) classes.set(k, { program: text(r.program), programcode: text(r.programcode), regulation: kind === 'Open' ? '' : text(r.regulation), semester: text(r.semester), required: 0, electives: new Map() }); return classes.get(k); };
    if (kind === 'Open') for (const o of offers) { const e = byId.get(String(o.electiveid)); if (e && inScope(a.scope, o)) at(o).electives.set(key(e.coursecode), { coursecode: e.coursecode, course: e.course, credit: e.credits || 0, seats: e.seats || 0, electivetype: 'Open' }); } else for (const c of courses) if (inScope(a.scope, c)) at(c).electives.set(key(c.coursecode), courseOf(c));
    const mine = saved.filter(e => inScope(a.scope, e) && (approved(e) || waiting(e)) && kindOf(e, { has: c => mapped.has(`${classKey(e)}|${c}`) }, openCodes) === kind); for (const e of mine) { const c = at(e); if (!c.electives.has(key(e.coursecode))) c.electives.set(key(e.coursecode), { ...courseOf(e), missing: true }); }
    for (const n of kind === 'Open' ? openNeeds.map(x => [x.classkey, x.noofelectives]) : needs.map(x => [id(x), x.noofelectives])) if (classes.has(n[0])) classes.get(n[0]).required = n[1];
    const codes = uniq([...classes.values()].map(c => c.programcode)), users = codes.length ? await User.find({ ...q, ...STUDENT, programcode: { $in: codes.map(exact) } }).select(PERSON.replace('photo ', '')).limit(MAXREPORT + 1).lean() : []; if (users.length > MAXREPORT) throw fail(`More than ${MAXREPORT} students. Ask for a smaller institution unit`);
    const students = new Map(), put = (k, c, r) => { const s = `${k}|${key(r.regno)}`; if (!students.has(s)) students.set(s, { key: s, name: text(r.name), regno: text(r.regno), section: text(r.section), email: text(r.email), program: c.program, programcode: c.programcode, regulation: c.regulation || text(r.regulation), semester: c.semester, required: c.required, assigned: [], waiting: [] }); return students.get(s); };
    const taken = new Map(); for (const e of mine) taken.set(key(e.regno), [...(taken.get(key(e.regno)) || []), id(e)]);
    for (const u of (await present(a.colid, users)).filter(u => !u.out && text(u.regno))) { let k = id(u); if (kind === 'Programwise' && !text(u.regulation)) k = (taken.get(key(u.regno)) || []).find(x => x.endsWith(`|${classKey(u)}`)) || [...classes.keys()].find(x => x.endsWith(`|${classKey(u)}`)) || k; if (classes.has(k)) put(k, classes.get(k), u); }
    for (const e of mine) { const c = classes.get(id(e)), s = put(id(e), c, { ...e, name: e.student, email: e.studentemail }); (approved(e) ? s.assigned : s.waiting).push({ coursecode: text(e.coursecode), course: text(e.course), at: e.approveddate || e.updatedAt || null, by: text(e.approvedby) }); }
    res.json({ students: [...students.values()].sort((x, y) => natural(x.program, y.program) || natural(x.semester, y.semester) || natural(x.section, y.section) || natural(x.name, y.name)), classes: [...classes].map(([k, c]) => ({ key: k, ...c, electives: [...c.electives.values()].sort((x, y) => natural(x.course, y.course)) })).sort((x, y) => natural(x.program, y.program) || natural(x.semester, y.semester)) });
  }));

  // The figures on the Electives card of the dashboard.
  async function summary(a, q) {
    const s = { colid: a.colid, academicyear: q.academicyear }, [courses, open, offers, saved, needs] = await Promise.all([CourseMap.find({ ...s, ...ACTIVE, ...ELECTIVE }).select('regulation programcode semester coursecode').lean(), OpenElective.countDocuments({ ...s, ...ACTIVE }), OpenOffer.countDocuments(s), Enroll.find({ ...s, status: /^(approved|applied|submitted)$/i }).select('programcode semester regno status').lean(), Requirement.find(s).select('regulation programcode semester').lean()]);
    const list = courses.filter(c => inScope(a.scope, c)), k = r => `${key(r.regulation)}|${classKey(r)}`, set = new Set(needs.map(k)), classes = new Set(list.map(k)), mine = saved.filter(e => inScope(a.scope, e));
    return { programwise: new Set(list.map(c => `${k(c)}|${key(c.coursecode)}`)).size, classes: classes.size, unset: [...classes].filter(c => !set.has(c)).length, open, offers, assigned: mine.filter(approved).length, students: new Set(mine.filter(approved).map(e => key(e.regno))).size, waiting: mine.filter(waiting).length };
  }
  return { summary };
}
module.exports = { attach };

// Routes of Ayurveda Practical (allocation, marks entry) and of the grace pages in Ayurveda Marks. Attached to the post-exam-ayurveda router, behind its login and menu guard.
const Exam = require('../Models/preexamayurvedads'), { Marks, Invite } = require('../Models/preexamayurvedaconductds');
const { PracticalOrder, PracticalSheet, GraceRule, Grace } = require('../Models/ayurvedapracticalds');
const E = require('../services/ayurvedaExamRules'), P = require('../services/preExamAyurvedaRules'), C = require('../services/preExamAyurvedaConductRules'), D = require('../services/preExamAyurvedaData'), G = require('../services/ayurvedaPracticalGraceRules');
const { fail } = E, { same } = P;

function attach(router, { handle, only, who, stale, reasonOf, examOf, courseOf, approvedOf, examLike, examFields, marksheetData, sendLetter }) {
  const base = '/:page/exam/:examid', one = `${base}/course/:code`, today = E.today, count = (l, f) => l.filter(f).length, plain = ({ photo, attendance, ...s }) => s;

  // ---------- Practical allocation ----------
  const practicalOf = async req => { const c = await courseOf(req); if (c.course.coursetype !== 'Practical') throw fail('Only courses with course type Practical in the regulation course map can be allocated here'); return c; };
  // Writes the combined result to the practical marks that every marksheet already reads.
  async function sync(colid, orderid, by) {
    const order = await PracticalOrder.findOne({ _id: orderid, colid }).lean(); if (!order) return null;
    const exam = await Exam.findOne({ _id: order.examid, colid }).lean(), students = (await approvedOf(colid, exam)).filter(r => D.takes(r, order.coursecode));
    const r = G.practicalResult(order, await PracticalSheet.find({ colid, orderid: String(orderid) }).lean(), students);
    await Marks.findOneAndUpdate({ colid, examid: order.examid, coursecode: order.coursecode }, { $set: { kind: 'Practical', course: order.course, source: 'allocation', maxmarks: r.maxmarks, passpercent: order.passpercent, entries: r.entries, submitted: r.complete, ...(r.complete ? { submittedAt: new Date() } : {}), updatedBy: by }, $inc: { revision: 1 } }, { upsert: true });
    return r;
  }
  const orderView = (o, sheets, students) => { const { entries, ...r } = G.practicalResult(o, sheets, students); return { ...o, _id: String(o._id), ...r, students: students.length, examiners: o.examiners.map(e => { const s = sheets.find(x => x.allotid === String(e._id)); return { ...e, id: String(e._id), role: G.roles[e.slot], entered: G.marked(s).length, submitted: !!s?.submitted }; }) }; };
  router.get(`${base}/practicals`, handle(async (req, res) => {
    only(req, 'practical-allocation');
    const exam = await examOf(req), colid = req.actor.colid, where = { colid, examid: exam._id };
    const [courses, roll, orders, sheets, marks] = await Promise.all([D.coursesOf(colid, exam), approvedOf(colid, exam), PracticalOrder.find(where).lean(), PracticalSheet.find(where).lean(), Marks.find(where).select('coursecode source').lean()]);
    res.json({ exam, courses: courses.filter(c => c.coursetype === 'Practical').map(c => { const o = orders.find(x => same(x.coursecode, c.coursecode)), students = roll.filter(r => D.takes(r, c.coursecode)); return { ...c, students: students.length, elsewhere: marks.some(m => same(m.coursecode, c.coursecode) && m.source !== 'allocation'), order: o ? orderView(o, sheets.filter(s => s.orderid === String(o._id)), students) : null }; }) });
  }));
  router.get(`${one}/practical`, handle(async (req, res) => {
    only(req, 'practical-allocation');
    const c = await practicalOf(req), [order, staff, invites] = await Promise.all([PracticalOrder.findOne(c.where).lean(), D.staffOf(req.actor.colid), Invite.find({ ...c.where, status: 'Approved' }).select('email type').lean()]), sheets = order ? await PracticalSheet.find({ colid: c.where.colid, orderid: String(order._id) }).lean() : [];
    const invited = new Map(invites.map(i => [String(i.email).toLowerCase(), i.type]));
    res.json({ exam: c.exam, course: c.course, students: c.students.map(plain), staff: staff.map(u => ({ name: u.name, email: u.email, role: u.role, invited: invited.get(String(u.email).toLowerCase()) || '' })).sort((a, b) => !!b.invited - !!a.invited), order: order ? { ...order, _id: String(order._id), examiners: order.examiners.map(e => ({ ...e, id: String(e._id) })) } : null, marked: Object.fromEntries(sheets.map(s => [s.allotid, { submitted: s.submitted, ids: G.marked(s) }])) });
  }));
  router.post(`${one}/practical`, handle(async (req, res) => {
    only(req, 'practical-allocation');
    const c = await practicalOf(req), colid = c.where.colid, old = await PracticalOrder.findOne(c.where).lean(), by = who(req.actor);
    if (!old && await Marks.exists({ ...c.where, source: { $ne: 'allocation' } })) throw fail('Marks of this course are already entered on Pre Exam Ayurveda > Practical marks entry, so it cannot be allocated', 409);
    if ((old?.revision || 0) !== Number(req.body?.revision || 0)) throw fail(stale, 409);
    const sheets = old ? await PracticalSheet.find({ colid, orderid: String(old._id) }).lean() : [], data = G.cleanPractical(req.body?.data || {}, { staff: await D.staffOf(colid), students: c.students, old, sheets });
    const saved = old ? await PracticalOrder.findOneAndUpdate({ ...c.where, revision: old.revision }, { $set: { course: c.course.course, ...data, updatedBy: by }, $inc: { revision: 1 } }, { new: true }).lean() : (await PracticalOrder.create({ ...c.where, course: c.course.course, ...data, revision: 1, createdBy: by, updatedBy: by })).toObject();
    if (!saved) throw fail(stale, 409);
    if (old) await PracticalSheet.deleteMany({ colid, orderid: String(old._id), allotid: { $nin: saved.examiners.map(e => String(e._id)) } });
    await sync(colid, saved._id, by); res.json({ ok: true });
  }));
  router.post(`${one}/practical/delete`, handle(async (req, res) => {
    only(req, 'practical-allocation');
    const c = await practicalOf(req), o = await PracticalOrder.findOne(c.where).lean(); if (!o) throw fail('Allocation not found', 404);
    const where = { colid: o.colid, orderid: String(o._id) };
    if ((await PracticalSheet.find(where).lean()).some(s => G.marked(s).length)) throw fail('Examiners have entered marks, so this allocation cannot be deleted', 409);
    if (!(await PracticalOrder.deleteOne({ _id: o._id, colid: o.colid, revision: o.revision })).deletedCount) throw fail(stale, 409);
    await PracticalSheet.deleteMany(where); await Marks.deleteOne({ ...c.where, source: 'allocation' }); res.json({ ok: true });
  }));
  router.post(`${one}/practical/unlock/:allot`, handle(async (req, res) => {
    only(req, 'practical-allocation');
    const c = await practicalOf(req), reason = reasonOf(req.body?.reason, 'The reason'), by = who(req.actor);
    const s = await PracticalSheet.findOneAndUpdate({ colid: c.where.colid, examid: c.where.examid, coursecode: c.where.coursecode, allotid: req.params.allot, submitted: true }, { $set: { submitted: false, updatedBy: `${by}: unlocked (${reason})` }, $inc: { revision: 1 } }).lean();
    if (!s) throw fail('These marks are not submitted, so there is nothing to unlock', 409);
    await sync(c.where.colid, s.orderid, by); res.json({ ok: true });
  }));
  async function letterOf(req) {
    const c = await practicalOf(req), order = await PracticalOrder.findOne(c.where).lean(), examiner = order?.examiners.find(e => String(e._id) === req.params.allot);
    if (!examiner) throw fail('Examiner not found', 404);
    const exam = examLike(c.exam, await D.institutionOf(req.actor.colid)), role = `${G.roles[examiner.slot]} practical examiner`;
    return { order, examiner, Model: PracticalOrder, subject: `Appointment as ${role}: ${order.course} (${order.coursecode}), ${exam.title}`, html: E.letterHtml({ exam, paper: { ...order, ...examFields(c.exam), totalmarks: G.maxOf(order, examiner.slot) }, examiner, issued: today(), menu: 'Ayurveda Practical > Practical marks entry', practical: { role, students: examiner.students.length } }) };
  }
  router.get(`${one}/practical/letter/:allot`, handle(async (req, res) => { only(req, 'practical-allocation'); const l = await letterOf(req); res.json({ html: l.html, subject: l.subject, to: l.examiner.email, sentAt: l.examiner.letterSentAt || null }); }));
  router.post(`${one}/practical/letter/:allot/send`, handle(async (req, res) => { only(req, 'practical-allocation'); res.json(await sendLetter(req, await letterOf(req))); }));

  // ---------- Practical marks entry: only the signed-in examiner's own students ----------
  const canEnter = (o, s) => !s?.submitted && today() >= o.startdate && today() <= o.enddate;
  const jobView = (o, e, s, exam) => ({ _id: String(e._id), ...examFields(exam), examname: exam.examname, examcode: P.examCode(exam), course: o.course, coursecode: o.coursecode, role: G.roles[e.slot], maxmarks: G.maxOf(o, e.slot), startdate: o.startdate, enddate: o.enddate, students: e.students.length, entered: G.marked(s).length, submitted: !!s?.submitted, open: canEnter(o, s) });
  router.get('/:page/practical/mine', handle(async (req, res) => {
    only(req, 'practical-marks');
    const colid = req.actor.colid, orders = await PracticalOrder.find({ colid, 'examiners.email': D.exact(req.actor.email || '-') }).sort({ startdate: -1 }).lean(), mine = orders.flatMap(o => o.examiners.filter(e => same(e.email, req.actor.email)).map(e => [o, e]));
    const [sheets, exams] = await Promise.all([PracticalSheet.find({ colid, allotid: { $in: mine.map(([, e]) => String(e._id)) } }).lean(), Exam.find({ colid, _id: { $in: orders.map(o => o.examid) } }).lean()]), by = new Map(exams.map(e => [String(e._id), e]));
    res.json({ today: today(), jobs: mine.filter(([o]) => by.has(o.examid)).map(([o, e]) => jobView(o, e, sheets.find(s => s.allotid === String(e._id)), by.get(o.examid))) });
  }));
  async function jobOf(req) {
    const colid = req.actor.colid, o = await PracticalOrder.findOne({ colid, 'examiners._id': req.params.id }).lean(), e = o?.examiners.find(x => String(x._id) === req.params.id && same(x.email, req.actor.email));
    if (!e) throw fail('This practical is not allocated to you', 404);
    const exam = await Exam.findOne({ _id: o.examid, colid }).lean(); if (!exam) throw fail('Exam not found', 404);
    const students = (await approvedOf(colid, exam)).filter(r => e.students.includes(r.studentid)).map(r => ({ studentid: r.studentid, seatno: r.seatno || '', regno: r.regno, rollno: r.rollno, name: r.name }));
    return { o, e, exam, students, sheet: await PracticalSheet.findOne({ colid, allotid: req.params.id }).lean() };
  }
  router.get('/:page/practical/:id', handle(async (req, res) => {
    only(req, 'practical-marks');
    const { o, e, exam, students, sheet } = await jobOf(req);
    res.json({ job: jobView(o, e, sheet, exam), students, sheet: { maxmarks: G.maxOf(o, e.slot), entries: sheet?.entries || {}, submitted: !!sheet?.submitted, revision: sheet?.revision || 0 } });
  }));
  router.post('/:page/practical/:id/save', handle(async (req, res) => {
    only(req, 'practical-marks');
    const { o, e, students, sheet } = await jobOf(req), colid = req.actor.colid, submit = req.body?.submit === true, by = who(req.actor), conflict = 'These marks were saved from another window. Reload before saving again.';
    if (sheet?.submitted) throw fail('You have already submitted these marks. Ask the exam office to unlock them.', 409);
    if (!canEnter(o, sheet)) throw fail(`Marks entry is open from ${o.startdate} to ${o.enddate}`, 403);
    if (Number(req.body?.revision || 0) !== (sheet?.revision || 0)) throw fail(conflict, 409);
    const { entries } = C.cleanMarks({ ...req.body, submit, maxmarks: G.maxOf(o, e.slot) }, students, 'Practical');
    const saved = await PracticalSheet.findOneAndUpdate({ colid, allotid: String(e._id), revision: sheet?.revision || 0, submitted: { $ne: true } }, { $set: { examid: o.examid, orderid: String(o._id), coursecode: o.coursecode, entries, updatedBy: by, ...(submit ? { submitted: true, submittedAt: new Date() } : {}) }, $inc: { revision: 1 } }, { new: true, upsert: !sheet }).lean();
    if (!saved) throw fail(conflict, 409);
    if (submit) await sync(colid, o._id, by);
    res.json({ revision: saved.revision, submitted: saved.submitted });
  }));

  // ---------- Grace marks rule ----------
  const noRule = { courses: [], overall: null, revision: 0, applyrev: 0 };
  router.get(`${base}/grace-rules`, handle(async (req, res) => {
    only(req, 'grace-rules');
    const exam = await examOf(req), where = { colid: req.actor.colid, examid: exam._id }, [courses, rule, graces] = await Promise.all([D.coursesOf(where.colid, exam), GraceRule.findOne(where).lean(), Grace.find(where).lean()]);
    res.json({ exam, courses: courses.map(({ papers, ...c }) => c), rule: rule || noRule, applied: graces.map(g => ({ coursecode: g.coursecode, students: count(Object.values(g.entries || {}), e => e.grace > 0), marks: G.total(g.entries) })) });
  }));
  router.post(`${base}/grace-rules`, handle(async (req, res) => {
    only(req, 'grace-rules');
    const exam = await examOf(req), where = { colid: req.actor.colid, examid: exam._id }, by = who(req.actor), [courses, old, graces] = await Promise.all([D.coursesOf(where.colid, exam), GraceRule.findOne(where).lean(), Grace.find(where).lean()]);
    if ((old?.revision || 0) !== Number(req.body?.revision || 0)) throw fail(stale, 409);
    const data = G.cleanGraceRules(req.body || {}, courses, graces);
    const saved = old ? await GraceRule.findOneAndUpdate({ ...where, revision: old.revision, applyrev: old.applyrev }, { $set: { ...data, updatedBy: by }, $inc: { revision: 1 } }, { new: true }).lean() : (await GraceRule.create({ ...where, ...data, revision: 1, createdBy: by, updatedBy: by })).toObject();
    if (!saved) throw fail(stale, 409); res.json({ rule: saved });
  }));

  // ---------- Apply grace marks ----------
  async function graceOf(req) {
    const c = await courseOf(req), [d, rule] = await Promise.all([marksheetData(req.actor.colid, c.exam), GraceRule.findOne({ colid: c.where.colid, examid: c.where.examid }).lean()]);
    return { ...c, plainRows: d.plain, rows: d.rows, graces: d.graces, rules: rule || noRule, saved: d.graces.find(g => same(g.coursecode, c.course.coursecode)) };
  }
  router.get(`${one}/grace`, handle(async (req, res) => {
    only(req, 'apply-grace');
    const g = await graceOf(req), code = g.course.coursecode, rule = g.rules.courses.find(r => same(r.coursecode, code)) || null, overall = g.rules.overall ?? null;
    res.json({ exam: g.exam, course: g.course, rule, overall, revision: g.saved?.revision || 0, updatedAt: g.saved?.updatedAt || null, updatedBy: g.saved?.updatedBy || '', rows: g.plainRows.flatMap(r => {
      const s = r.subjects.find(x => same(x.coursecode, code)); if (!s) return [];
      const e = g.saved?.entries?.[r.studentid], used = G.givenTo(g.graces, r.studentid, code), left = overall === null ? Infinity : Math.max(0, E.r2(overall - used)), stale_ = !!e && (e.original !== s.obtained || e.pass !== s.pass);
      return [{ studentid: r.studentid, seatno: r.seatno, regno: r.regno, name: r.name, external: s.external ?? null, internal: s.internal ?? null, original: s.obtained, max: s.max, pass: s.pass, result: s.result, ready: G.scored(s), suggested: G.suggest(r, code, { rules: g.rules, graces: g.graces }), limit: G.maxGrace(s, rule, left), used, grace: e && !stale_ ? e.grace : null, stale: stale_ && e.grace > 0 }];
    }) });
  }));
  router.post(`${one}/grace`, handle(async (req, res) => {
    only(req, 'apply-grace');
    const g = await graceOf(req), by = who(req.actor), where = g.where;
    if ((g.saved?.revision || 0) !== Number(req.body?.revision || 0)) throw fail(stale, 409);
    const entries = G.cleanGrace(req.body?.entries, g.plainRows, g.course.coursecode, g);
    if (!await GraceRule.findOneAndUpdate({ _id: g.rules._id, colid: where.colid, revision: g.rules.revision, applyrev: g.rules.applyrev }, { $inc: { applyrev: 1 } })) throw fail(stale, 409);
    const saved = g.saved ? await Grace.findOneAndUpdate({ ...where, revision: g.saved.revision }, { $set: { course: g.course.course, entries, updatedBy: by }, $inc: { revision: 1 } }, { new: true }).lean() : await Grace.create({ ...where, course: g.course.course, entries, revision: 1, createdBy: by, updatedBy: by });
    if (!saved) throw fail(stale, 409);
    res.json({ students: count(Object.values(entries), e => e.grace > 0), marks: G.total(entries) });
  }));
}
module.exports = { attach };

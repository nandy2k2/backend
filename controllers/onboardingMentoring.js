// Query and View query, Teacher Registration, Assign mentorship, Social detail, Student Health History, Student counselling,
// Student meeting and their reports. Uses the login check and the helpers of onboardingDesk.js.
const User = require('../Models/user'), { Query, Mentor, Social, Health, Meeting, Remark, Counter } = require('../Models/onboardingdeskds'), M = require('../services/onboardingMentoring'), masters = require('../services/studentMasters'), { locked } = require('../services/ledgerFromStructure');
const { text, key, semKey } = M, NOTSTUDENT = { role: { $not: /^\s*student\s*$/i } }, FACULTY = { role: /^\s*faculty\s*$/i }, MISSING = 'This record was not found. Refresh the page.';
module.exports = (router, { may, run, fail, stop, oid, list, rowsOf, exact, people, one, KIND, STUDENT, by }) => {
  const count = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`, mailOf = a => key(a.email);
  const staffOf = async colid => (await User.find({ colid, ...NOTSTUDENT, status: { $ne: 0 }, excluded: { $ne: 'Yes' } }).select('name email role department').sort({ name: 1 }).limit(20000).lean()).filter(u => text(u.email) && text(u.name)).map(u => ({ email: key(u.email), name: text(u.name), role: text(u.role), department: text(u.department) }));
  const staffMap = async colid => new Map((await staffOf(colid)).map(u => [u.email, u]));
  const classQ = q => { const s = { academicyear: text(q.academicyear), programcode: text(q.programcode), semester: text(q.semester), section: text(q.section) }; if (!s.academicyear || !s.programcode || !s.semester) throw fail('Choose the academic year, program and semester'); return s; };
  const inYear = s => ({ academicyear: exact(s.academicyear), programcode: exact(s.programcode) }), sameTerm = s => r => M.sameClass(r, s);
  const pupils = async (colid, s, more = '') => (await User.find({ colid, ...STUDENT, ...inYear(s) }).select(`name regno rollno gender phone academicyear program programcode semester section ${more}`).sort({ name: 1 }).limit(10000).lean()).filter(sameTerm(s));
  const pupil = s => ({ _id: String(s._id), name: text(s.name), regno: text(s.regno), rollno: text(s.rollno), gender: text(s.gender), mobile: text(s.phone), section: text(s.section) });
  const checkRows = async (raw, fn) => { const rows = rowsOf(raw), seen = new Map(); return rows.map(r => { const o = fn(r), k = o.same; if (k && !o.error) { if (seen.has(k)) o.error = `Same as row ${seen.get(k)}`; else seen.set(k, r.rowNumber); } return { ...o, rowNumber: r.rowNumber }; }); };
  const saveRows = async (rows, write, name) => { const results = []; for (const r of rows) { let { error } = r; if (!error) try { await write(r); } catch (e) { if (!e.status && e.code !== 11000) console.error('Onboarding upload', e); error = e.status ? e.message : e.code === 11000 ? 'This is already added' : 'Could not be saved. Try again.'; } results.push({ rowNumber: r.rowNumber, name: name(r) || '-', status: error ? 'Failed' : 'Saved', error }); } return { results }; };
  const forUser = ({ same, student, value, ...r }) => r, whoIs = (x, regno) => { const l = x.byRegno.get(key(regno)) || []; return !text(regno) ? 'Enter the Reg no' : l.length > 1 ? 'More than one student has this Reg no' : l.length ? '' : `${text(regno)} is not a student`; };

  router.get('/staff', may('query', 'mentor', 'mentorassigned', 'health', 'inward', 'outward', 'facultyprofile'), run(async (req, a) => ({ rows: await staffOf(a.colid), me: mailOf(a) })));
  router.get('/pupils', may('mentor', 'social', 'health', 'meeting', 'counsel', 'session', 'extra', 'mentorship', 'meetingreport', 'mentorassigned', 'certificate', 'duplicate', 'feelist'), run(async (req, a) => {
    const s = classQ(req.query), rows = await pupils(a.colid, s), held = new Map((await Mentor.find({ colid: a.colid, ...inYear(s) }).lean()).filter(m => semKey(m.semester) === semKey(s.semester)).map(m => [m.studentid, m]));
    return { rows: rows.map(r => { const m = held.get(String(r._id)); return { ...pupil(r), mentor: m?.mentor || '', mentoremail: m?.mentoremail || '', assignmentid: m ? String(m._id) : '' }; }) };
  }));

  /* ---------- Social detail, Student Health History and Student meeting use the shared list, save, delete and upload ---------- */
  const find = (r, x) => (r.studentid ? x.byId.get(text(r.studentid)) : one(x.byRegno, r.regno)), day = 'This student already has an entry on this date. Edit that entry.';
  KIND.social = { page: ['social'], Model: Social, word: 'social detail', name: v => v.student, load: (a, rows) => people(a.colid, rows), clean: (r, x, old) => M.social(r, find(r, x), old), dup: day, field: 'date' };
  KIND.health = { page: ['health'], Model: Health, word: 'health record', name: v => v.student, load: async (a, rows) => ({ ...await people(a.colid, rows), staff: await staffMap(a.colid) }), clean: (r, x, old) => M.health(r, find(r, x), x.staff, old), dup: day, field: 'date' };
  KIND.meeting = { page: ['meeting'], Model: Meeting, word: 'meeting', name: v => v.student, load: (a, rows) => people(a.colid, rows), clean: (r, x, old) => M.meeting(r, find(r, x), old), dup: 'This note is already saved for the student on this date', field: 'note' };
  // Several students of the grid together: all of them are saved, or none.
  router.post('/meeting/save', may('meeting'), run(async (req, a) => {
    const b = req.body || {}, s = classQ(b), rows = list(b.rows).map(r => (r && typeof r === 'object' ? r : {})), errors = {}; if (!rows.length || rows.length > 500) throw fail('Select 1 to 500 students'); if (new Set(rows.map(r => text(r.id))).size !== rows.length) throw fail('A student is selected twice');
    const x = await people(a.colid, rows.map(r => ({ studentid: r.id }))), made = rows.map(r => { const m = M.meeting({ ...s, note: r.note, suggestion: r.suggestion, nextdate: r.nextdate }, x.byId.get(text(r.id))); for (const [f, t] of Object.entries(m.errors)) errors[`${text(r.id)}.${f}`] = t; return m.value; }); stop(errors);
    return locked(`${a.colid}|studentmeeting`, async () => { const have = new Set(await Meeting.distinct('uniquekey', { colid: a.colid, uniquekey: { $in: made.map(v => v.uniquekey) } })); for (const v of made) if (have.has(v.uniquekey)) errors[`${v.studentid}.note`] = KIND.meeting.dup; if (Object.keys(errors).length) throw fail(KIND.meeting.dup, 409, errors); await Meeting.insertMany(made.map(v => ({ colid: a.colid, ...v, ...by(a) }))); return { message: `Meeting of ${count(made.length, 'student')} saved` }; });
  }));

  /* ---------- Assign mentorship ---------- */
  const mentorKey = (id, s) => `${id}|${key(s.academicyear)}|${semKey(s.semester)}`;
  const assignment = (a, s, m) => ({ colid: a.colid, academicyear: text(s.academicyear), program: text(s.program) || text(s.programcode), programcode: text(s.programcode), semester: text(s.semester), section: text(s.section), studentid: String(s._id), student: text(s.name), regno: text(s.regno), rollno: text(s.rollno), mentor: m.name, mentoremail: m.email, uniquekey: mentorKey(s._id, s), ...by(a) });
  const complete = s => (text(s.academicyear) && text(s.programcode) && text(s.semester) ? '' : 'The student record has no academic year, program or semester');
  // replace: also change students who already have another mentor in this semester.
  const assign = (a, students, mentorOf, replace) => locked(`${a.colid}|mentorship`, async () => {
    const rows = students.map(s => assignment(a, s, mentorOf(s))), have = new Map((await Mentor.find({ colid: a.colid, uniquekey: { $in: rows.map(r => r.uniquekey) } }).lean()).map(m => [m.uniquekey, m])), other = rows.filter(r => have.has(r.uniquekey) && have.get(r.uniquekey).mentoremail !== r.mentoremail);
    if (other.length && !replace) throw fail(`${other.length === 1 ? `${other[0].student} already has` : `${count(other.length, 'student')} already have`} another mentor in this semester`, 409, { taken: other.map(r => `${r.student}: ${have.get(r.uniquekey).mentor}`).slice(0, 20).join(', ') });
    const todo = rows.filter(r => have.get(r.uniquekey)?.mentoremail !== r.mentoremail); if (todo.length) await Mentor.bulkWrite(todo.map(r => ({ updateOne: { filter: { colid: a.colid, uniquekey: r.uniquekey }, update: { $set: r }, upsert: true } }))); return todo.length;
  });
  router.post('/mentor/assign', may('mentor'), run(async (req, a) => {
    const b = req.body || {}, s = classQ(b), ids = [...new Set(list(b.ids).map(oid))], m = (await staffMap(a.colid)).get(key(b.mentoremail)), errors = {}; if (!m) errors.mentor = 'Choose the mentor from the list'; if (!ids.length || ids.length > 1000) errors.students = 'Select 1 to 1,000 students'; stop(errors);
    const students = (await pupils(a.colid, s)).filter(x => ids.includes(String(x._id))); if (students.length !== ids.length) throw fail('Some students are not in this class now. Refresh the page.', 400, { students: 'Some students are not in this class now. Refresh the page.' });
    const n = await assign(a, students, () => m, b.replace === true); return { message: n ? `${count(n, 'student')} assigned to ${m.name}` : `The selected students already have ${m.name}` };
  }));
  router.post('/mentor/remove', may('mentor'), run(async (req, a) => { const ids = list(req.body?.ids); if (!ids.length || ids.length > 1000) throw fail('Select 1 to 1,000 students'); const r = await Mentor.deleteMany({ colid: a.colid, _id: { $in: ids.map(oid) } }); return { message: `Mentor removed from ${count(r.deletedCount, 'student')}` }; }));
  const mentorRows = async (a, raw) => { const all = rowsOf(raw), [x, staff] = await Promise.all([people(a.colid, all), staffMap(a.colid)]); return checkRows(all, r => { const s = one(x.byRegno, r.regno), m = staff.get(key(r.mentoremail)), error = [whoIs(x, r.regno) || complete(s), !text(r.mentoremail) ? 'Enter the mentor email' : m ? '' : `${text(r.mentoremail)} is not an active user`].filter(Boolean).join('. '); return { regno: text(r.regno), name: text(s?.name), mentoremail: text(r.mentoremail), mentor: m?.name || '', semester: text(s?.semester), programcode: text(s?.programcode), same: s && mentorKey(s._id, s), student: s, value: m, error }; }); };
  router.post('/mentor/upload/check', may('mentor'), run(async (req, a) => ({ rows: (await mentorRows(a, req.body?.rows)).map(forUser) })));
  router.post('/mentor/upload', may('mentor'), run(async (req, a) => saveRows(await mentorRows(a, req.body?.rows), r => assign(a, [r.student], () => r.value, false), r => r.name || r.regno)));
  router.get('/mentorassigned/list', may('mentorassigned'), run(async (req, a) => {
    const s = classQ(req.query), rows = (await Mentor.find({ colid: a.colid, ...inYear(s) }).sort({ mentor: 1, student: 1 }).limit(20000).lean()).filter(sameTerm(s)), now = new Map((await User.find({ colid: a.colid, _id: { $in: rows.map(r => r.studentid) } }).select('gender phone email').lean()).map(u => [String(u._id), u]));
    return { rows: rows.map(({ uniquekey, __v, colid, ...r }) => ({ ...r, gender: text(now.get(r.studentid)?.gender), mobile: text(now.get(r.studentid)?.phone), email: text(now.get(r.studentid)?.email) })) };
  }));

  /* ---------- Mentorship report and Student meeting reports ---------- */
  const MODEL = { social: Social, health: Health, meeting: Meeting, remark: Remark };
  async function entries(a, q, kinds) {
    const s = classQ(q), from = M.day(q.from), to = M.day(q.to); if (from === null || to === null || (from && to && to < from)) throw fail('Check the dates. To date must not be before From date.');
    const range = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) }, filter = { colid: a.colid, ...inYear(s), ...(Object.keys(range).length ? { date: range } : {}), ...(q.studentid ? { studentid: oid(q.studentid) } : {}) };
    const rows = (await Promise.all(kinds.map(async k => (await MODEL[k].find(filter).sort({ date: -1, _id: -1 }).limit(5001).lean()).filter(sameTerm(s)).map(r => [k, r])))).flat().sort((x, y) => y[1].date.localeCompare(x[1].date) || x[1].student.localeCompare(y[1].student)); return { list: rows.slice(0, 5000), more: rows.length > 5000 };
  }
  router.get('/mentorship/entries', may('mentorship'), run(async (req, a) => { const r = await entries(a, req.query, Object.keys(MODEL)); return { rows: r.list.map(([k, v]) => M.entry(k, v)), more: r.more }; }));
  router.get('/meetingreport/entries', may('meetingreport'), run(async (req, a) => { const r = await entries(a, req.query, ['meeting']); return { rows: r.list.map(([, { uniquekey, __v, colid, ...v }]) => v), more: r.more }; }));

  /* ---------- Student counselling ---------- */
  const student = async (a, id) => { const u = await User.findOne({ colid: a.colid, role: /^\s*student\s*$/i, _id: oid(id) }).select([...M.FIELDS.keys(), 'photo', 'birthdate'].join(' ')).lean(); if (!u) throw fail('This student was not found. Refresh the page.', 404); return u; };
  const categoriesOf = async colid => (await masters.load(colid)).categories;
  const update = async (a, id, set) => {
    const change = { ...set }; if ('dob' in set) change.birthdate = set.dob ? new Date(`${set.dob}T00:00:00.000Z`) : null;
    if (Object.keys(change).length) await User.updateOne({ _id: id, colid: a.colid }, { $set: change }, { runValidators: true });
  };
  router.get('/counsel/students', may('counsel'), run(async (req, a) => ({ rows: (await pupils(a.colid, classQ(req.query), 'category quota email fathername fathermobile address aadhar dob birthdate photo')).map(s => ({ ...pupil(s), email: text(s.email), category: text(s.category), quota: text(s.quota), photo: text(s.photo), missing: [['phone', 'Mobile'], ['gender', 'Gender'], ['category', 'Category'], ['address', 'Address'], ['fathername', "Father's name"], ['fathermobile', "Father's mobile"], ['aadhar', 'Aadhaar number']].filter(([k]) => !text(s[k])).map(x => x[1]).concat(s.dob || s.birthdate ? [] : ['Date of birth']) })) })));
  router.get('/counsel/one/:id', may('counsel'), run(async (req, a) => {
    const u = await student(a, req.params.id), id = String(u._id), [cats, mentors, ...rows] = await Promise.all([categoriesOf(a.colid), Mentor.find({ colid: a.colid, studentid: id }).sort({ _id: -1 }).lean(), ...Object.entries(MODEL).map(async ([k, m]) => (await m.find({ colid: a.colid, studentid: id }).sort({ date: -1 }).limit(200).lean()).map(r => M.entry(k, r)))]);
    return { _id: id, name: text(u.name), regno: text(u.regno), photo: text(u.photo), groups: M.profile(u, cats), mentor: mentors.find(m => M.sameClass(m, { ...u, section: '' }))?.mentor || '', entries: rows.flat().sort((x, y) => y.date.localeCompare(x.date)) };
  }));
  router.post('/counsel/save', may('counsel'), run(async (req, a) => { const u = await student(a, req.body?.id), r = M.profileChanges(req.body?.values, u, await categoriesOf(a.colid)); stop(r.errors); await update(a, u._id, r.set); return { message: Object.keys(r.set).length ? `Details of ${text(r.set.name || u.name)} saved` : 'Nothing was changed' }; }));
  const counselRows = async (a, raw) => {
    const all = rowsOf(raw), [x, cats] = await Promise.all([people(a.colid, all), categoriesOf(a.colid)]), ids = [...x.byId.keys()], full = new Map((await User.find({ colid: a.colid, _id: { $in: ids } }).select([...M.FIELDS.keys(), 'birthdate'].join(' ')).lean()).map(u => [String(u._id), u]));
    return checkRows(all, r => { const s = one(x.byRegno, r.regno), u = s && full.get(String(s._id)), { rowNumber, regno, ...v } = r, p = u ? M.profileChanges(v, u, cats, true) : { set: {}, errors: {} }, error = [whoIs(x, regno), ...Object.entries(p.errors).map(([k, t]) => `${M.FIELDS.get(k)?.label || k}: ${t}`), u && !Object.keys(p.set).length && !Object.keys(p.errors).length ? 'Nothing to change' : ''].filter(Boolean).join('. '); return { regno: text(regno), name: text(s?.name), changes: Object.keys(p.set).map(k => M.FIELDS.get(k).label).join(', '), same: s && String(s._id), student: s, value: p.set, error }; });
  };
  router.post('/counsel/upload/check', may('counsel'), run(async (req, a) => ({ rows: (await counselRows(a, req.body?.rows)).map(forUser) })));
  router.post('/counsel/upload', may('counsel'), run(async (req, a) => saveRows(await counselRows(a, req.body?.rows), r => update(a, r.student._id, r.value), r => r.name || r.regno)));

  /* ---------- Teacher Registration ---------- */
  const teacher = u => ({ _id: String(u._id), name: text(u.name), email: text(u.email), phone: text(u.phone), department: text(u.department), designation: text(u.designation), status: Number(u.status) === 0 ? 0 : 1 });
  const faculty = (colid, q = {}) => User.find({ colid, ...FACULTY, ...q }).select('name email phone department designation status').sort({ name: 1 }).limit(20000).lean();
  const cleanTeacher = (b, u, a) => {
    const e = {}, name = M.words(e, 'name', b.name, 150, 'Enter the name'), phone = text(b.phone).replace(/[\s()-]/g, ''), s = key(b.status), status = ['1', 'active', 'yes'].includes(s) ? 1 : ['0', 'not active', 'inactive', 'no'].includes(s) ? 0 : null;
    if (phone && phone !== text(u?.phone) && !/^\+?\d{10,15}$/.test(phone)) e.phone = 'Enter 10 to 15 digits'; if (status === null) e.status = 'Choose Active or Not active'; else if (!status && u && key(u.email) === mailOf(a)) e.status = 'You cannot make your own login not active'; return { value: { name, phone, status }, errors: e };
  };
  router.get('/teachers', may('teachers'), run(async (req, a) => ({ rows: (await faculty(a.colid)).map(teacher), me: mailOf(a) })));
  router.post('/teachers/save', may('teachers'), run(async (req, a) => { const [u] = await faculty(a.colid, { _id: oid(req.body?.id) }); if (!u) throw fail(MISSING, 404); const r = cleanTeacher(req.body, u, a); stop(r.errors); await User.updateOne({ _id: u._id, colid: a.colid }, { $set: r.value }); return { message: `${r.value.name} saved` }; }));
  router.post('/teachers/status', may('teachers'), run(async (req, a) => {
    const ids = [...new Set(list(req.body?.ids).map(oid))], status = req.body?.status; if (!ids.length || ids.length > 500) throw fail('Select 1 to 500 teachers'); if (![0, 1].includes(status)) throw fail('Choose Active or Not active');
    const rows = await faculty(a.colid, { _id: { $in: ids } }); if (rows.length !== ids.length) throw fail(MISSING, 404); if (!status && rows.some(u => key(u.email) === mailOf(a))) throw fail('You cannot make your own login not active'); await User.updateMany({ colid: a.colid, ...FACULTY, _id: { $in: ids } }, { $set: { status } }); return { message: `${count(ids.length, 'teacher')} set to ${status ? 'Active' : 'Not active'}` };
  }));
  const teacherRows = async (a, raw) => { const all = rowsOf(raw), have = new Map((await faculty(a.colid)).map(u => [key(u.email), u])); return checkRows(all, r => { const u = have.get(key(r.email)), c = cleanTeacher({ name: text(r.name) || u?.name, phone: text(r.phone) || u?.phone, status: text(r.status) }, u, a), error = [!text(r.email) ? 'Enter the email' : u ? '' : `${text(r.email)} is not a user with role Faculty`, ...Object.values(c.errors)].filter(Boolean).join('. '); return { email: text(r.email), name: c.value.name, phone: c.value.phone, status: text(r.status), same: key(r.email), student: u, value: c.value, error }; }); };
  router.post('/teachers/upload/check', may('teachers'), run(async (req, a) => ({ rows: (await teacherRows(a, req.body?.rows)).map(forUser) })));
  router.post('/teachers/upload', may('teachers'), run(async (req, a) => saveRows(await teacherRows(a, req.body?.rows), r => User.updateOne({ _id: r.student._id, colid: a.colid }, { $set: r.value }), r => r.name)));

  /* ---------- Query and View query ---------- */
  // Only the user who asked and the user who was asked can see a query.
  const shownQ = (q, me) => ({ _id: String(q._id), qno: q.qno, from: q.username || q.email, fromemail: q.email, to: q.touser, toemail: q.toemail, status: q.status, mine: q.email === me, messages: q.messages, createdAt: q.messages[0]?.at, lastat: q.lastat, waiting: q.status === 'Open' ? q.toemail === me : false });
  router.get('/query/mine', may('query'), run(async (req, a) => ({ rows: (await Query.find({ colid: a.colid, email: mailOf(a) }).sort({ lastat: -1 }).limit(2000).lean()).map(q => shownQ(q, mailOf(a))) })));
  router.get('/query/inbox', may('queryview'), run(async (req, a) => ({ rows: (await Query.find({ colid: a.colid, toemail: mailOf(a) }).sort({ lastat: -1 }).limit(2000).lean()).map(q => shownQ(q, mailOf(a))) })));
  const cleanQuery = (b, staff, a) => { const e = {}, to = staff.get(key(b.toemail)), body = M.words(e, 'query', b.query, 2000, 'Enter the query'); if (!to) e.touser = text(b.toemail) ? `${text(b.toemail)} is not an active user` : 'Choose the user'; else if (to.email === mailOf(a)) e.touser = 'Choose another user, not yourself'; return { to, body, errors: e }; };
  const ask = async (a, to, body) => {
    const twice = await Query.findOne({ colid: a.colid, email: mailOf(a), toemail: to.email, status: 'Open', 'messages.0.text': body }).select('qno').lean(); if (twice) throw fail(`The same query is already open as ${twice.qno}`, 409, { query: `The same query is already open as ${twice.qno}` });
    const at = new Date(), year = M.todayIndia().slice(0, 4), c = await Counter.findOneAndUpdate({ colid: a.colid, name: `query-${year}` }, { $inc: { n: 1 } }, { upsert: true, new: true }).lean(), name = a.name || a.email;
    return Query.create({ colid: a.colid, qno: `QR-${year}-${String(c.n).padStart(4, '0')}`, email: mailOf(a), user: a.email, username: name, touser: to.name, toemail: to.email, status: 'Open', messages: [{ by: name, email: mailOf(a), text: body, at }], lastat: at });
  };
  router.post('/query/save', may('query'), run(async (req, a) => { const r = cleanQuery(req.body || {}, await staffMap(a.colid), a); stop(r.errors); const q = await locked(`${a.colid}|query|${mailOf(a)}`, () => ask(a, r.to, r.body)); return { message: `Query ${q.qno} sent to ${r.to.name}` }; }));
  const part = async (a, id) => { const q = await Query.findOne({ colid: a.colid, _id: oid(id), $or: [{ email: mailOf(a) }, { toemail: mailOf(a) }] }).lean(); if (!q) throw fail(MISSING, 404); return q; };
  // An answer makes it Answered. Another message from the person who asked opens it again.
  router.post('/query/reply', may('query', 'queryview'), run(async (req, a) => {
    const q = await part(a, req.body?.id), e = {}, body = M.words(e, 'text', req.body?.text, 2000, 'Enter your message'); stop(e); if (q.status === 'Closed') throw fail('This query is closed', 409); if (q.messages.length >= 200) throw fail('This query has too many messages. Add a new query.');
    const at = new Date(), r = await Query.updateOne({ _id: q._id, status: { $ne: 'Closed' } }, { $push: { messages: { by: a.name || a.email, email: mailOf(a), text: body, at } }, $set: { status: q.toemail === mailOf(a) ? 'Answered' : 'Open', lastat: at } }); if (!r.modifiedCount) throw fail('This query is closed', 409); return { message: q.toemail === mailOf(a) ? `Response sent to ${q.username}` : `Message sent to ${q.touser}` };
  }));
  router.post('/query/close', may('query'), run(async (req, a) => { const q = await part(a, req.body?.id); if (q.email !== mailOf(a)) throw fail('Only the user who asked can close it', 403); await Query.updateOne({ _id: q._id }, { $set: { status: 'Closed', lastat: new Date() } }); return { message: `${q.qno} closed` }; }));
  router.post('/query/delete', may('query'), run(async (req, a) => { const q = await part(a, req.body?.id); if (q.email !== mailOf(a)) throw fail('Only the user who asked can delete it', 403); const r = await Query.deleteOne({ _id: q._id, 'messages.1': { $exists: false } }); if (!r.deletedCount) throw fail('A query with a response cannot be deleted. Close it instead.', 409); return { message: `${q.qno} deleted` }; }));
  const queryRows = async (a, raw) => { const all = rowsOf(raw), staff = await staffMap(a.colid); return checkRows(all, r => { const c = cleanQuery(r, staff, a); return { toemail: text(r.toemail), touser: c.to?.name || '', query: c.body, same: `${key(r.toemail)}|${key(c.body)}`, value: c, error: Object.values(c.errors).join('. ') }; }); };
  router.post('/query/upload/check', may('query'), run(async (req, a) => ({ rows: (await queryRows(a, req.body?.rows)).map(forUser) })));
  router.post('/query/upload', may('query'), run(async (req, a) => saveRows(await queryRows(a, req.body?.rows), r => locked(`${a.colid}|query|${mailOf(a)}`, () => ask(a, r.value.to, r.value.body)), r => r.touser)));
};

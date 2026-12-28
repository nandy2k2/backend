// Onboarding: Exam duty, Practical batch new, Fees Assign, Student GR, Student Leave request, Student remark and its report,
// Material upload and download. Mounted at /api/v2/onboarding-desk. colid and the user come from the login token.
const router = require('express').Router(), mongoose = require('mongoose'), jwt = require('jsonwebtoken'), multer = require('multer');
const User = require('../Models/user'), Program = require('../Models/mprograms'), Fees = require('../Models/fees'), Ledger = require('../Models/ledgerstud'), CourseMap = require('../Models/regulationcoursemapds'), Syllabus = require('../Models/syllabusds'), InsDetails = require('../Models/insdetails');
const { Duty, Batch, Leave, Remark, Material, Slot, Mentor, Social, Health, Meeting, Counter } = require('../Models/onboardingdeskds');
const { canOpen } = require('../services/crm2PageAccess'), masters = require('../services/studentMasters'), D = require('../services/onboardingDesk'), C = require('../services/feesCollection'), { locked, setupFor } = require('../services/ledgerFromStructure'), store = require('../services/examFileStore');
const { text, key, uniq } = D, P = '/onboarding/';
const PAGE = { duty: 'exam-duty', batch: 'practical-batch-new', fees: 'fees-assign', gr: 'student-gr', leave: 'student-leave-request', remark: 'student-remark', report: 'student-remark-report', upload: 'material-upload', download: 'material-download', slot: 'timeslot-master', attend: 'admin-attendance', attendreport: 'admin-attendance-report', homework: 'homework-assign', homeworkcheck: 'homework-check', paper: 'question-paper-entry', bank: 'question-bank-entry', paperview: 'question-paper-view', bankview: 'question-bank-view', query: 'query', queryview: 'query-view', teachers: 'teacher-registration', mentor: 'assign-mentorship', social: 'social-detail', health: 'student-health-history', counsel: 'student-counselling', meeting: 'student-meeting', mentorassigned: 'mentor-assignment-report', mentorship: 'mentorship-report', meetingreport: 'student-meeting-report', certtype: 'certificate-type-master', daily: '/menu-reports/daily-collection', studentlist: '/menu-reports/student-list', feelist: '/menu-reports/fee-receive-list', facultyprofile: '/menu-reports/faculty-profile', inwardreport: '/menu-reports/inward', outwardreport: '/menu-reports/outward', inward: '/menu-utility/inward', outward: '/menu-utility/outward', duplicate: '/menu-utility/duplicate-fees-receipt', enrollment: '/menu-utility/enrollment-change', certificate: '/menu-utility/certificate-issue', circular: '/menu-utility/circular-entry', notice: '/menu-utility/notice-entry', noticeview: '/menu-utility/view-notice', circularview: '/menu-utility/view-circular', communicate: '/menu-utility/student-communication', summary: '/menu-utility/attendance-summary', photo: '/menu-utility/student-photo-bulk', roll: '/menu-utility/auto-roll-no', bill: '/menu-utility/assessment-bill', placement: '/menu-utility/campus-placement', scholar: '/menu-utility/scholarship-entry', absentsms: '/menu-utility/attendance-sms', feehead: '/menu-master/fees-type', feeentry: '/menu-master/fees-entry', feepay: '/menu-students/fees-collection', register: '/menu-students/registration', profile: '/menu-students/student-profile', extra: '/menu-students/extra-fees', session: '/menu-students/daily-sessions', leaveapply: '/menu-teacher/leave-apply', document: '/menu-utility/student-document-upload', syllabusview: '/menu-utility/syllabus-view' }, pathOf = p => (PAGE[p][0] === '/' ? PAGE[p] : P + PAGE[p]);
const { semKey } = require('../services/examConductRules');
const exact = v => new RegExp(`^\\s*${text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i'), STUDENT = { role: /^student$/i, excluded: { $ne: 'Yes' }, status: { $ne: 0 } };
const fail = (message, status = 400, errors) => Object.assign(Error(message), { status, errors }), stop = errors => { if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, errors); };
const oid = v => { if (typeof v !== 'string' || !/^[a-f0-9]{24}$/i.test(v)) throw fail('Invalid record'); return v; }, list = v => (Array.isArray(v) ? v : []), n = (c, one) => `${c} ${one}${c === 1 ? '' : 's'}`;
const rowsOf = v => { if (!list(v).length) throw fail('There are no rows to upload'); if (v.length > 500) throw fail('Upload at most 500 rows at a time'); return v.map((r, i) => ({ ...(r && typeof r === 'object' ? r : {}), rowNumber: Number(r?.rowNumber) || i + 2 })); };
const run = fn => async (req, res) => { try { const r = await fn(req, req.actor, res); if (r !== undefined) res.json(r); } catch (e) { const dup = e.code === 11000; if (!e.status && !dup) console.error('Onboarding desk', e); if (!res.headersSent) res.status(e.status || (dup ? 409 : 500)).json({ message: dup ? 'This is already added' : e.status ? e.message : 'Something went wrong. Try again.', errors: e.errors }); } };
router.use(async (req, res, next) => {
  try {
    let id; try { id = jwt.verify(text(req.get('authorization')).replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET); if (id.purpose || !id.user || !Number(id.colid)) throw Error(); } catch { return res.status(401).json({ message: 'Please log in again' }); }
    const a = await require('../services/linkedInstitutionSession').actor(id).catch(() => null); if (!a) return res.status(401).json({ message: 'Please log in again' });
    if (/^student$/i.test(a.role)) return res.status(403).json({ message: 'Staff login required' }); req.actor = { ...a, colid: Number(a.colid) }; res.set('Cache-Control', 'no-store'); next();
  } catch (e) { console.error(e); res.status(500).json({ message: 'Something went wrong. Try again.' }); }
});
const may = (...pages) => async (req, res, next) => { try { if (!await canOpen(req.actor, pages.map(pathOf))) return res.status(403).json({ message: 'You do not have access to this page. Ask your administrator to allow it in Menu access.' }); next(); } catch (e) { console.error(e); res.status(500).json({ message: 'Something went wrong. Try again.' }); } };
const by = a => ({ user: a.email, username: a.name || a.email });

/* ---------- lists for the dropdowns ---------- */
const teachersOf = async colid => new Map((await User.find({ colid, role: /^\s*faculty\s*$/i, status: { $ne: 0 }, excluded: { $ne: 'Yes' } }).select('name email').sort({ name: 1 }).lean()).map(t => [key(t.email), { email: text(t.email), name: text(t.name) }]));
// Academic years with their programs: from Program master, the regulation course map, Syllabus entry new and the students.
async function yearsOf(colid) {
  const group = (Model, match) => Model.aggregate([{ $match: { colid, ...match } }, { $group: { _id: { y: '$academicyear', c: '$programcode', s: '$semester' }, program: { $first: '$program' } } }]), [own, ...rest] = await Promise.all([Program.find({ colid }).select('year program programcode').lean(), group(CourseMap, { status: { $not: /^inactive$/i } }), group(Syllabus, { ayurvedagroupid: { $type: 'string', $ne: '' } }), group(User, STUDENT)]), seen = new Map();
  for (const r of [...own.map(p => ({ _id: { y: p.year, c: p.programcode }, program: p.program })), ...rest.flat()]) { const x = { academicyear: text(r._id.y), program: text(r.program) || text(r._id.c), programcode: text(r._id.c), semester: text(r._id.s) }, k = [x.academicyear, x.programcode, x.semester].map(key).join('|'); if (x.academicyear && x.programcode && !/^na$/i.test(x.academicyear) && !seen.has(k)) seen.set(k, x); }
  return [...seen.values()];
}
router.get('/options', may(...Object.keys(PAGE)), run(async (req, { colid }) => {
  const [m, years, groups, teachers, ins, old] = await Promise.all([masters.load(colid), yearsOf(colid), User.aggregate([{ $match: { colid, ...STUDENT } }, { $group: { _id: { y: '$academicyear', c: '$programcode', s: '$semester', x: '$section' }, program: { $first: '$program' }, n: { $sum: 1 } } }]), teachersOf(colid), InsDetails.findOne({ colid }).select('institutionname address logolink').lean(), Promise.all([Remark, Mentor, Social, Health, Meeting].map(m => m.aggregate([{ $match: { colid } }, { $group: { _id: { y: '$academicyear', c: '$programcode', s: '$semester', x: '$section' }, program: { $first: '$program' } } }]))).then(x => x.flat())]);
  const row = (g, count) => ({ academicyear: text(g._id.y), programcode: text(g._id.c), program: text(g.program) || text(g._id.c), semester: text(g._id.s), section: text(g._id.x), n: count });
  return { programs: m.programs, semesters: m.semesters, sections: m.sections, years, groups: [...groups.map(g => row(g, g.n)), ...old.map(g => row(g, 0))].filter(g => g.academicyear && g.programcode && g.semester), teachers: [...teachers.values()], types: D.TYPES, institution: ins || null, today: D.todayIndia() };
}));
const scopeQ = q => { const s = { academicyear: text(q.academicyear), programcode: text(q.programcode), semester: text(q.semester) }; if (!s.academicyear || !s.programcode || !s.semester) throw fail('Choose the academic year, program and semester'); return s; };
const scoped = s => ({ academicyear: exact(s.academicyear), programcode: exact(s.programcode), semester: exact(s.semester) });
const classOf = (colid, s, fields) => User.find({ colid, ...STUDENT, ...scoped(s) }).select(`name regno rollno gender section quota category email academicyear program programcode semester ${fields || ''}`).sort({ name: 1 }).limit(3000).lean();
router.get('/students', may('leave', 'remark', 'report'), run(async (req, a) => ({ rows: (await classOf(a.colid, scopeQ(req.query))).map(s => ({ _id: String(s._id), name: s.name, regno: s.regno, rollno: s.rollno || '', section: s.section || '' })) })));

/* ---------- Exam duty, Practical batch new, Leave request and Remark: list, save, delete, upload ---------- */
const FIELDS = 'name regno rollno academicyear program programcode semester section';
async function people(colid, rows) {
  const ids = [...new Set(rows.flatMap(r => [...list(r.studentids), r.studentid]).filter(v => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v)))], regnos = [...new Set(rows.flatMap(r => [...regnosOf(r.regnos), text(r.regno)]).filter(Boolean))];
  const found = await User.find({ colid, role: /^student$/i, $or: [{ _id: { $in: ids } }, { regno: { $in: regnos.map(exact) } }] }).select(FIELDS).lean(), byRegno = new Map();
  for (const s of found) { const k = key(s.regno); byRegno.set(k, [...(byRegno.get(k) || []), s]); } return { byId: new Map(found.map(s => [String(s._id), s])), byRegno };
}
const regnosOf = v => text(v).split(/[,;\n]/).map(text).filter(Boolean);
const one = (map, regno) => { const l = map.get(key(regno)) || []; return l.length === 1 ? l[0] : null; };
const KIND = {
  duty: { page: ['duty'], Model: Duty, word: 'charge', name: v => `${v.level} ${v.particular}`, load: async () => ({}), clean: r => D.duty(r), dup: 'This level, particular and base is already added', field: 'particular' },
  batch: { page: ['batch'], Model: Batch, word: 'batch', words: 'batches', name: v => v.batch, load: async a => ({ m: await masters.load(a.colid) }), clean: (r, x) => D.batch(r, x.m), dup: 'This batch is already added for the program and semester', field: 'batch' },
  slot: { page: ['slot'], Model: Slot, word: 'time slot', name: v => `${v.programcode}, semester ${v.semester}, ${v.timeslot || `${v.from} to ${v.to}`}`, load: async a => ({ m: await masters.load(a.colid) }), clean: (r, x) => require('../services/adminAttendance').slot(r, x.m), dup: 'This time slot is already added for the program and semester', field: 'from' },
  remark: { page: ['remark'], see: ['remark', 'report'], Model: Remark, word: 'remark', name: v => v.student, load: async (a, rows) => people(a.colid, rows), clean: (r, x, old) => D.remark(r, r.studentid ? x.byId.get(text(r.studentid)) : one(x.byRegno, r.regno), old), dup: 'This remark is already saved for the student on this date', field: 'remark' },
  leave: {
    page: ['leave'], Model: Leave, word: 'leave request', name: v => v.students.map(s => s.name).join(', ').slice(0, 80), load: async (a, rows) => ({ ...await people(a.colid, rows), teachers: await teachersOf(a.colid) }),
    clean: (r, x, old) => { const ids = [...new Set(list(r.studentids).map(text))], nos = uniq(regnosOf(r.regnos)), want = ids.length ? ids.map(i => [i, x.byId.get(i)]) : nos.map(k => [k, one(x.byRegno, k)]); return D.leave(r, want.filter(w => w[1]).map(w => w[1]), want.filter(w => !w[1]).map(w => (ids.length ? 'a deleted student' : w[0])), x.teachers, old); }
  }
};
const many = (k, c) => (c === 1 ? `1 ${k.word}` : `${c} ${k.words || `${k.word}s`}`);
// A student cannot have two leave requests for the same day.
async function clash(a, v, id) {
  const hit = await Leave.findOne({ colid: a.colid, 'students.id': { $in: v.students.map(s => s.id) }, from: { $lte: v.to }, to: { $gte: v.from }, ...(id ? { _id: { $ne: id } } : {}) }).lean(); if (!hit) return '';
  const s = hit.students.find(x => v.students.some(y => y.id === x.id)); return `${s.name} already has ${hit.reqno} from ${hit.from} to ${hit.to}`;
}
async function write(kind, a, value, old) {
  const k = KIND[kind]; if (k.write) return k.write(a, value, old);
  if (kind === 'leave') return locked(`${a.colid}|studentleave`, async () => {
    const bad = await clash(a, value, old?._id); if (bad) throw fail(bad, 409, { students: bad });
    if (old) return Leave.updateOne({ _id: old._id, colid: a.colid }, { $set: { ...value, ...by(a) } });
    const reqdate = D.todayIndia(), year = reqdate.slice(0, 4), c = await Counter.findOneAndUpdate({ colid: a.colid, name: `leave-${year}` }, { $inc: { n: 1 } }, { upsert: true, new: true }).lean();
    return Leave.create({ colid: a.colid, reqno: `LR-${year}-${String(c.n).padStart(4, '0')}`, reqdate, ...value, ...by(a) });
  });
  try { return old ? await k.Model.updateOne({ _id: old._id, colid: a.colid }, { $set: { ...value, ...by(a) } }) : await k.Model.create({ colid: a.colid, ...(k.extra ? await k.extra(a, value) : {}), ...value, ...by(a) }); } catch (e) { throw e.code === 11000 ? fail(k.dup, 409, { [k.field]: k.dup }) : e; }
}
async function checked(kind, a, raw) {
  const k = KIND[kind], rows = rowsOf(raw), x = await k.load(a, rows), out = rows.map(r => ({ r, ...k.clean(r, x) })), seen = new Map();
  const have = k.dup ? new Set(await k.Model.distinct('uniquekey', { colid: a.colid, uniquekey: { $in: out.map(o => o.value.uniquekey).filter(Boolean) } })) : null, taken = [];
  for (const o of out) {
    if (Object.keys(o.errors).length) continue; const v = o.value;
    if (k.overlap) { const bad = await k.overlap(a, v, taken); if (bad) o.errors.row = bad; else taken.push({ v, row: o.r.rowNumber }); }
    else if (have) { if (seen.has(v.uniquekey)) o.errors.row = `Same as row ${seen.get(v.uniquekey)}`; else if (have.has(v.uniquekey)) o.errors.row = k.dup; else seen.set(v.uniquekey, o.r.rowNumber); }
    else { const t = taken.find(b => b.v.from <= v.to && b.v.to >= v.from && b.v.students.some(s => v.students.some(z => z.id === s.id))), bad = t ? `The dates overlap with row ${t.row}` : await clash(a, v); if (bad) o.errors.row = bad; else taken.push({ v, row: o.r.rowNumber }); }
  }
  return out;
}
const kindOf = (req, res, next) => { if (!Object.hasOwn(KIND, req.params.kind)) return res.status(404).json({ message: 'Not found' }); return may(...(req.method === 'GET' ? KIND[req.params.kind].see || KIND[req.params.kind].page : KIND[req.params.kind].page))(req, res, next); };
router.get('/list/:kind', kindOf, run(async (req, a) => {
  const { kind } = req.params, q = { colid: a.colid }; if (kind === 'remark' && req.query.programcode) Object.assign(q, scoped(scopeQ(req.query)));
  const rows = await KIND[kind].Model.find(q).select('-uniquekey -__v').sort(kind === 'duty' ? { level: 1, particular: 1 } : kind === 'batch' ? { program: 1, semester: 1, batch: 1 } : kind === 'slot' ? { program: 1, semester: 1, from: 1, to: 1 } : ['remark', 'social', 'health', 'meeting'].includes(kind) ? { date: -1, _id: -1 } : { _id: -1 }).limit(5001).lean(); return { rows: rows.slice(0, 5000), more: rows.length > 5000 };
}));
router.post('/save/:kind', kindOf, run(async (req, a) => {
  const { kind } = req.params, k = KIND[kind], b = req.body || {}, old = b.id ? await k.Model.findOne({ _id: oid(b.id), colid: a.colid }).lean() : null; if (b.id && !old) throw fail('This record was not found. Refresh the page.', 404);
  // Several batch names can be added at once.
  if (kind === 'batch' && !old && Array.isArray(b.batches)) { const names = b.batches.map(text); if (!names.length || names.length > 50) throw fail('Enter 1 to 50 batch names', 400, { batch: 'Enter 1 to 50 batch names' }); const out = await checked(kind, a, names.map(batch => ({ ...b, batch }))), bad = out.find(o => Object.keys(o.errors).length); if (bad) stop(bad.errors.row ? { batch: `${bad.value.batch}: ${/^Same/.test(bad.errors.row) ? 'entered twice' : bad.errors.row}` } : bad.errors); await Batch.insertMany(out.map(o => ({ colid: a.colid, ...o.value, ...by(a) }))); return { message: `${many(k, names.length)} added` }; }
  const { value, errors } = k.clean(b, await k.load(a, [b]), old); stop(errors); const made = await write(kind, a, value, old); return { message: kind === 'leave' && !old ? `Leave request ${made.reqno} saved` : `${k.word[0].toUpperCase()}${k.word.slice(1)} saved` };
}));
router.post('/delete/:kind', kindOf, run(async (req, a) => { const ids = list(req.body?.ids); if (!ids.length || ids.length > 500) throw fail('Select 1 to 500 records'); const k = KIND[req.params.kind]; if (k.hold) await k.hold(a, ids.map(oid)); const r = await k.Model.deleteMany({ _id: { $in: ids.map(oid) }, colid: a.colid }); return { message: `${many(k, r.deletedCount)} deleted` }; }));
const shown = (r, v) => ({ ...v, teacheremail: v.teacheremail || text(r.teacheremail), students: v.students?.map(s => s.name).join(', '), regnos: text(r.regnos), regno: v.regno || text(r.regno), level: v.level || text(r.level), charge: v.charge || text(r.charge), minimum: v.minimum ?? text(r.minimum) });
router.post('/upload/:kind/check', kindOf, run(async (req, a) => ({ rows: (await checked(req.params.kind, a, req.body?.rows)).map(o => ({ ...shown(o.r, o.value), rowNumber: o.r.rowNumber, error: Object.values(o.errors).join('. ') })) })));
router.post('/upload/:kind', kindOf, run(async (req, a) => {
  const { kind } = req.params, results = []; let rows = list(req.body?.rows);
  for (const o of await checked(kind, a, rows)) { let error = Object.values(o.errors).join('. '); if (!error) try { await write(kind, a, o.value); } catch (e) { error = e.status ? e.message : 'Could not be saved. Try again.'; } results.push({ rowNumber: o.r.rowNumber, name: KIND[kind].name(o.value) || '-', status: error ? 'Failed' : 'Saved', error }); } return { results };
}));

/* ---------- Student GR ---------- */
const grRow = s => ({ _id: String(s._id), grno: s.grno || '', adddate: D.dayOf(s.gradddate), joiningdate: D.dayOf(s.joiningdate), regno: s.regno || '', rollno: s.rollno || '', name: s.name || '', gender: s.gender || '', academicyear: s.academicyear || '', program: s.program || '', programcode: s.programcode || '', semester: s.semester || '', section: s.section || '' });
router.get('/gr/students', may('gr'), run(async (req, a) => ({ rows: (await classOf(a.colid, scopeQ(req.query), 'grno gradddate joiningdate')).map(grRow) })));
router.get('/gr/report', may('gr'), run(async (req, a) => { const rows = await User.find({ colid: a.colid, role: /^student$/i, grno: { $nin: [null, ''] } }).select(`${FIELDS} rollno gender grno gradddate joiningdate`).limit(20000).lean(); return { rows: rows.map(grRow).sort((x, y) => x.grno.localeCompare(y.grno, undefined, { numeric: true })) }; }));
async function heldBy(colid, rows) { const ids = new Set(rows.map(r => text(r?.id))), nos = [...new Set(rows.map(r => text(r?.grno)).filter(Boolean))]; if (!nos.length) return new Map(); return new Map((await User.find({ colid, role: /^student$/i, grno: { $in: nos.map(exact) } }).select('grno name regno').lean()).filter(s => !ids.has(String(s._id))).map(s => [key(s.grno), `${s.name} (${s.regno})`])); }
// An empty date in a file keeps the present one; on the page it clears the date.
async function saveGr(a, rows, keep) {
  return locked(`${a.colid}|studentgr`, async () => {
    const ids = rows.map(r => text(r?.id)).filter(v => /^[a-f0-9]{24}$/i.test(v)), students = new Map((await User.find({ colid: a.colid, role: /^student$/i, _id: { $in: ids } }).select('name regno').lean()).map(s => [String(s._id), s])), r = D.gr(rows, students, await heldBy(a.colid, rows)); stop(r.errors);
    await User.bulkWrite(r.rows.map(v => { const set = { grno: v.grno }, unset = {}; for (const [f, d] of [['gradddate', v.adddate], ['joiningdate', v.joiningdate]]) if (d) set[f] = new Date(`${d}T00:00:00.000Z`); else if (!keep) unset[f] = 1; return { updateOne: { filter: { _id: v.id, colid: a.colid }, update: { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) } } }; }));
  });
}
router.post('/gr/save', may('gr'), run(async (req, a) => { const rows = list(req.body?.rows); if (!rows.length || rows.length > 500) throw fail('Select 1 to 500 students'); if (new Set(rows.map(r => text(r?.id))).size !== rows.length) throw fail('A student is selected twice'); await saveGr(a, rows); return { message: `GR details of ${n(rows.length, 'student')} saved` }; }));
async function grUpload(a, raw) {
  const rows = rowsOf(raw), { byRegno } = await people(a.colid, rows), found = rows.map(r => one(byRegno, r.regno)), seen = new Map(), items = rows.map((r, i) => ({ id: String(found[i]?._id || `row-${i}`), grno: r.grno, adddate: r.adddate, joiningdate: r.joiningdate }));
  const { rows: clean, errors } = D.gr(items, new Map(found.filter(Boolean).map(s => [String(s._id), s])), await heldBy(a.colid, items));
  return rows.map((r, i) => { const e = ['grno', 'adddate', 'joiningdate'].map(f => errors[`${items[i].id}.${f}`]).filter(Boolean), s = found[i]; if (!text(r.regno)) e.unshift('Enter the Reg no'); else if (!s) e.unshift((byRegno.get(key(r.regno)) || []).length > 1 ? 'More than one student has this Reg no' : `${text(r.regno)} is not a student`); else if (seen.has(items[i].id)) e.unshift(`Same student as row ${seen.get(items[i].id)}`); else seen.set(items[i].id, r.rowNumber); return { ...clean[i], rowNumber: r.rowNumber, regno: text(r.regno), name: s?.name || '', error: e.join('. ') }; });
}
router.post('/gr/upload/check', may('gr'), run(async (req, a) => ({ rows: (await grUpload(a, req.body?.rows)).map(({ id, ...r }) => r) })));
router.post('/gr/upload', may('gr'), run(async (req, a) => { const results = []; for (const r of await grUpload(a, req.body?.rows)) { let { error } = r; if (!error) try { await saveGr(a, [r], true); } catch (e) { error = e.status ? e.message : 'Could not be saved. Try again.'; } results.push({ rowNumber: r.rowNumber, name: r.name || r.regno, grno: r.grno, status: error ? 'Failed' : 'Saved', error }); } return { results }; }));

/* ---------- Fees Assign ---------- */
const MARK = 'Fees Assign', feeKey = f => `${key(f.feegroup)}|${key(f.feeitem ?? f.feeeitem)}`, feesOf = (colid, s) => Fees.find({ colid, ...scoped(s) }).lean();
const given = { feetransferretired: { $ne: true }, programtransferid: { $not: /./ } };
router.get('/fees/students', may('fees'), run(async (req, a) => {
  const s = scopeQ(req.query), [students, fees, dates] = await Promise.all([classOf(a.colid, s, 'feecategory regulation Major Minor'), feesOf(a.colid, s), setupFor(a.colid, s)]), led = await Ledger.find({ colid: a.colid, ...scoped(s), regno: { $in: students.map(x => x.regno).filter(Boolean) }, ...given }).select('regno feegroup feeitem amount').lean(), has = new Map();
  for (const l of led) { const k = key(l.regno); has.set(k, [...(has.get(k) || []), feeKey(l)]); }
  return { duedate: D.dayOf(dates?.enddate), fees: fees.map(f => ({ _id: String(f._id), key: feeKey(f), feeitem: text(f.feeeitem), feegroup: text(f.feegroup), amount: C.money(f.amount), quota: text(f.quota), gender: text(f.gender), category: text(f.category), feecategory: text(f.feecategory) })).sort((x, y) => x.feeitem.localeCompare(y.feeitem)), rows: students.map(x => ({ _id: String(x._id), name: x.name, regno: x.regno || '', rollno: x.rollno || '', gender: x.gender || '', quota: x.quota || '', section: x.section || '', has: has.get(key(x.regno)) || [], fits: fees.filter(f => C.feeFits(f, x)).map(f => String(f._id)), blocked: !text(x.regno) || /^na$/i.test(text(x.regno)) ? 'No Reg no' : !text(x.email) ? 'No email' : '' })) };
}));
const amountError = v => (!(v > 0 && v <= D.MAX) ? 'Enter an amount above 0' : '');
// One student at a time, under the same lock as automatic ledger creation, so a double click or two users cannot add the fee twice.
async function assign(a, s, fee, amount, duedate) {
  const scope = D.scopeOf(s); return locked(`${a.colid}|${key(s.regno || s.email)}|${key(scope.academicyear)}|${key(scope.programcode)}|${key(scope.semester)}`, async () => {
    if (await Ledger.exists({ colid: a.colid, regno: exact(s.regno), ...scoped(scope), feegroup: exact(fee.feegroup), feeitem: exact(fee.feeeitem), ...given })) throw fail(`${text(fee.feeeitem)} is already in the ledger`, 409);
    const row = C.ledgerRow({ ...s, colid: a.colid }, { ...fee, amount, feecategory: scope.semester, refundamount: Math.min(Number(fee.refundamount) || 0, amount) }, scope, C.toDate(duedate), a); await Ledger.insertMany([{ ...row, program: scope.program, comments: MARK }]);
  });
}
const PERSON = `${FIELDS} email institution admissionyear regulation Major Minor quota gender category feecategory status excluded`;
const usable = s => (!s || s.status === 0 || s.excluded === 'Yes' ? 'This student was not found or is not active' : !text(s.regno) || /^na$/i.test(text(s.regno)) ? 'The student has no Reg no' : !text(s.email) ? 'The student has no email' : '');
router.post('/fees/assign', may('fees'), run(async (req, a) => {
  const b = req.body || {}, s = scopeQ(b), rows = list(b.rows), errors = {}, due = D.day(b.duedate); if (!due) errors.duedate = due === null ? 'This is not a valid date' : 'Enter the due date'; const fee = typeof b.feeid === 'string' && /^[a-f0-9]{24}$/i.test(b.feeid) ? await Fees.findOne({ _id: b.feeid, colid: a.colid, ...scoped(s) }).lean() : null; if (!fee) errors.fee = 'Choose the fee item'; if (!rows.length || rows.length > 500) errors.rows = 'Select 1 to 500 students';
  const amounts = rows.map(r => D.number(r?.amount)); rows.forEach((r, i) => { const e = amountError(amounts[i]); if (e) errors[`${text(r?.id)}.amount`] = e; }); if (new Set(rows.map(r => text(r?.id))).size !== rows.length) errors.rows = 'A student is selected twice'; stop(errors);
  const found = new Map((await User.find({ colid: a.colid, role: /^student$/i, _id: { $in: rows.map(r => oid(r.id)) } }).select(PERSON).lean()).map(u => [String(u._id), u])), failed = []; let done = 0, total = 0;
  for (const [i, r] of rows.entries()) { const u = found.get(r.id); try { const bad = usable(u) || (D.sameScope(u, s) ? '' : 'The student is no longer in this program and semester'); if (bad) throw fail(bad); await assign(a, u, fee, amounts[i], due); done++; total += amounts[i]; } catch (e) { if (!e.status) console.error('Fees Assign', e); failed.push({ id: r.id, employee: u ? `${u.name} (${u.regno})` : 'Student', reason: e.status ? e.message : 'Could not be saved. Try again.' }); } }
  return { message: done ? `${text(fee.feeeitem)} assigned to ${n(done, 'student')}, total ₹${C.money(total).toLocaleString('en-IN')}` : 'Nothing was assigned', done, failed };
}));
router.get('/fees/report', may('fees'), run(async (req, a) => { const rows = await Ledger.find({ colid: a.colid, comments: MARK }).select('academicyear program programcode semester student regno feegroup feeitem feecategory amount paid concession balance duedate classdate name').sort({ _id: -1 }).limit(10001).lean(); return { rows: rows.slice(0, 10000).map(r => ({ ...r, duedate: D.dayOf(r.duedate), classdate: D.dayOf(r.classdate) })), more: rows.length > 10000 }; }));
// Program and semester come from the student. The amount may be left empty when the fee structure gives one clear amount.
async function feeUpload(a, raw) {
  const rows = rowsOf(raw), regnos = [...new Set(rows.map(r => text(r.regno)).filter(Boolean))], found = await User.find({ colid: a.colid, role: /^student$/i, regno: { $in: regnos.map(exact) } }).select(PERSON).lean(), map = new Map(), cache = new Map(), seen = new Map(), out = []; for (const s of found) map.set(key(s.regno), [...(map.get(key(s.regno)) || []), s]);
  for (const r of rows) {
    const e = [], hits = map.get(key(r.regno)) || [], s = hits.length === 1 ? hits[0] : null, due = D.day(r.duedate); let fee = null, amount = text(r.amount) ? D.number(r.amount) : null;
    if (!text(r.regno)) e.push('Enter the Reg no'); else if (hits.length > 1) e.push('More than one student has this Reg no'); else if (!s) e.push(`${text(r.regno)} is not a student`); else if (usable(s)) e.push(usable(s)); if (due === null) e.push('Due date is not a valid date'); else if (!due) e.push('Enter the due date'); if (!text(r.feeitem)) e.push('Enter the fee item'); if (amount !== null && amountError(amount)) e.push(amountError(amount));
    if (s && !usable(s) && text(r.feeitem)) { const scope = D.scopeOf(s), k = [scope.academicyear, scope.programcode, scope.semester].map(key).join('|'); if (!cache.has(k)) cache.set(k, await feesOf(a.colid, scope)); const all = cache.get(k).filter(f => key(f.feeeitem) === key(r.feeitem)), fit = all.filter(f => C.feeFits(f, s)); if (!all.length) e.push(`${text(r.feeitem)} is not in the fee structure of ${scope.programcode}, semester ${scope.semester}`); else if (!fit.length) e.push(`${text(r.feeitem)} has no fee for the quota, gender or category of this student`); else { if (amount === null && new Set(fit.map(f => C.money(f.amount))).size > 1) e.push('This fee item has different amounts. Enter the amount.'); [fee] = fit; if (amount === null) { amount = C.money(fee.amount); if (!e.length && amountError(amount)) e.push('Enter the amount'); } } }
    if (fee && !e.length) { const k = `${s._id}|${feeKey(fee)}`; if (seen.has(k)) e.push(`Same as row ${seen.get(k)}`); else { seen.set(k, r.rowNumber); if (await Ledger.exists({ colid: a.colid, regno: exact(s.regno), ...scoped(D.scopeOf(s)), feegroup: exact(fee.feegroup), feeitem: exact(fee.feeeitem), ...given })) e.push('Already in the ledger'); } }
    out.push({ s, fee, view: { rowNumber: r.rowNumber, regno: text(r.regno), name: s?.name || '', feeitem: text(fee?.feeeitem) || text(r.feeitem), amount: Number.isFinite(amount) ? amount : text(r.amount), duedate: due || text(r.duedate), error: e.join('. ') } });
  }
  return out;
}
router.post('/fees/upload/check', may('fees'), run(async (req, a) => ({ rows: (await feeUpload(a, req.body?.rows)).map(o => o.view) })));
router.post('/fees/upload', may('fees'), run(async (req, a) => { const results = []; for (const o of await feeUpload(a, req.body?.rows)) { let { error } = o.view; if (!error) try { await assign(a, o.s, o.fee, o.view.amount, o.view.duedate); } catch (e) { if (!e.status) console.error('Fees Assign', e); error = e.status ? e.message : 'Could not be saved. Try again.'; } results.push({ ...o.view, status: error ? 'Failed' : 'Saved', error }); } return { results }; }));

/* ---------- Material upload and download ---------- */
// Courses of a class: the regulation course map together with Syllabus entry new. "1", "Sem 1" and "Semester 1" are the same semester.
// A class without courses in the chosen year gets those of the latest other year, and `from` says which one, so the screen can tell the user.
const ACTIVE = { status: { $not: /^inactive$/i } }, AYUR = { ayurvedagroupid: { $type: 'string', $ne: '' } };
async function courseLists(colid, s) {
  const where = { colid, programcode: exact(s.programcode) }, term = semKey(s.semester), year = key(s.academicyear);
  const [map, syl, m] = await Promise.all([CourseMap.find({ ...where, ...ACTIVE }).select('academicyear semester course coursecode').lean(), Syllabus.find({ ...where, ...AYUR }).select('academicyear semester course coursecode unit module chaptercontentslno chaptercontent syllabus').lean(), masters.load(colid)]);
  const all = [...map, ...syl].filter(c => text(c.coursecode)), mine = all.filter(c => semKey(c.semester) === term), pick = rows => { const years = uniq(rows.map(r => text(r.academicyear))).sort(masters.natural), y = years.find(x => key(x) === year) ?? years[years.length - 1]; return { from: y !== undefined && key(y) !== year ? y : '', rows: rows.filter(r => key(r.academicyear) === key(y)) }; };
  const got = pick(mine), courses = new Map(); for (const r of got.rows) if (!courses.has(key(r.coursecode))) courses.set(key(r.coursecode), { course: text(r.course) || text(r.coursecode), coursecode: text(r.coursecode) });
  const chapters = [...courses.values()].flatMap(x => { const p = pick(syl.filter(r => semKey(r.semester) === term && key(r.coursecode) === key(x.coursecode) && String(r.chaptercontent || r.syllabus || '').trim())); return p.rows.map(r => ({ coursecode: x.coursecode, unit: text(r.unit), module: text(r.module), no: text(r.chaptercontentslno), chapter: String(r.chaptercontent || r.syllabus).trim(), from: p.from })); });
  return { courses: [...courses.values()].sort((a, b) => masters.natural(a.course, b.course)), from: got.from, semesters: [...new Map(all.filter(r => text(r.semester)).map(r => [semKey(r.semester), text(r.semester)])).values()].sort(masters.natural), chapters: chapters.sort((x, y) => masters.natural(`${x.unit} ${x.module} ${x.no}`, `${y.unit} ${y.module} ${y.no}`)), sections: uniq(m.sections.filter(x => key(x.programcode) === key(s.programcode) && semKey(x.semester) === term).map(x => x.section)) };
}
// Every course with its class, for the filters above the files.
router.get('/material/catalogue', may('upload', 'download', 'homeworkcheck', 'paper', 'bank'), run(async (req, a) => {
  const group = (Model, match) => Model.aggregate([{ $match: { colid: a.colid, ...match } }, { $group: { _id: { academicyear: '$academicyear', programcode: '$programcode', semester: '$semester', coursecode: '$coursecode' }, course: { $first: '$course' } } }]), rows = (await Promise.all([group(CourseMap, ACTIVE), group(Syllabus, AYUR)])).flat();
  return { rows: rows.map(r => ({ academicyear: text(r._id.academicyear), programcode: text(r._id.programcode), semester: text(r._id.semester), coursecode: text(r._id.coursecode), course: text(r.course) || text(r._id.coursecode) })).filter(r => r.coursecode) };
}));
router.get('/material/courses', may('upload', 'download'), run(async (req, a) => courseLists(a.colid, scopeQ(req.query))));
router.get('/material/list', may('upload', 'download'), run(async (req, a) => { const rows = await Material.find({ colid: a.colid }).select('-key -bucket -region -store -__v').sort({ _id: -1 }).limit(5001).lean(); return { rows: rows.slice(0, 5000), more: rows.length > 5000 }; }));
const receive = multer({ storage: multer.memoryStorage(), limits: { fileSize: store.S3_LIMIT, files: 1, fields: 5, fieldSize: 100000 } }).single('file');
const programOf = async (colid, s, all) => { const p = (all || await yearsOf(colid)).find(x => key(x.academicyear) === key(s.academicyear) && key(x.programcode) === key(s.programcode)); if (!p) throw fail('This program was not found for the academic year', 400, { program: 'This program was not found for the academic year' }); return { academicyear: p.academicyear, program: p.program, programcode: p.programcode, semester: (await masters.load(colid)).semesters.find(x => semKey(x) === semKey(s.semester)) || s.semester }; };
// The same file cannot be given twice to a section of a course.
const twice = async (a, v, filename, id) => { const old = await Material.findOne({ colid: a.colid, academicyear: v.academicyear, programcode: v.programcode, semester: v.semester, coursecode: v.coursecode, type: v.type, chapter: v.chapter, filename, sections: { $in: v.sections }, ...(id ? { _id: { $ne: id } } : {}) }).select('sections').lean(); return old ? `${filename} is already uploaded for section ${old.sections.filter(s => v.sections.includes(s)).join(', ')}` : ''; };
const needAws = async colid => { if (!store.usable(await store.deps.config(colid))) throw fail('File upload needs AWS. Add a default AWS configuration for this institution in Aws configuration.', 409); };
// One file with its details as JSON.
async function readForm(req, res) {
  await new Promise((ok, no) => receive(req, res, e => (e ? no(fail(e.code === 'LIMIT_FILE_SIZE' ? 'Each file must be 40 MB or smaller' : 'The file could not be read')) : ok())));
  let b; try { b = JSON.parse(req.body?.details || ''); } catch { throw fail('The details are missing'); } if (!b || typeof b !== 'object') throw fail('The details are missing'); return b;
}
router.post('/material/save', may('upload'), run(async (req, a, res) => {
  const b = await readForm(req, res);
  const s = await programOf(a.colid, scopeQ(b)), { value, errors } = D.material(b, await courseLists(a.colid, s)), f = D.file(req.file); if (f.error) errors.file = f.error; stop(errors);
  const v = { ...s, ...value }, bad = await twice(a, v, f.name); if (bad) throw fail(bad, 409, { file: bad }); await needAws(a.colid); const place = await store.put(a.colid, f, 'study-material');
  try { await Material.create({ colid: a.colid, ...v, filename: f.name, mime: f.mime, size: f.data.length, ...place, data: undefined, ...by(a) }); } catch (e) { await store.remove({ colid: a.colid, ...place }).catch(() => {}); throw e; } return { message: `${f.name} uploaded` };
}));
router.post('/material/update', may('upload'), run(async (req, a) => {
  const old = await Material.findOne({ _id: oid(req.body?.id), colid: a.colid }).lean(); if (!old) throw fail('This material was not found. Refresh the page.', 404); const { value, errors } = D.material({ ...req.body, coursecode: old.coursecode }, await courseLists(a.colid, old)); stop(errors); const bad = await twice(a, { ...old, ...value }, old.filename, old._id); if (bad) throw fail(bad, 409, { sections: bad });
  await Material.updateOne({ _id: old._id, colid: a.colid }, { $set: { ...value, ...by(a) } }); return { message: `${old.filename} saved` };
}));
router.post('/material/delete', may('upload'), run(async (req, a) => { const ids = list(req.body?.ids); if (!ids.length || ids.length > 100) throw fail('Select 1 to 100 files'); const rows = await Material.find({ _id: { $in: ids.map(oid) }, colid: a.colid }).lean(); await Material.deleteMany({ _id: { $in: rows.map(r => r._id) }, colid: a.colid }); for (const r of rows) await store.remove(r).catch(() => {}); return { message: `${n(rows.length, 'file')} deleted` }; }));
// Excel rows: the file itself is chosen beside the sheet and matched by its name.
router.post('/material/upload/check', may('upload'), run(async (req, a) => {
  const rows = rowsOf(req.body?.rows), cache = new Map(), seen = new Map(), out = [], years = await yearsOf(a.colid);
  for (const r of rows) { const e = {}; let value = {}; try { const q = scopeQ(r), k = Object.values(q).map(key).join('|'); if (!cache.has(k)) cache.set(k, await (async () => { try { const s = await programOf(a.colid, q, years); return { s, lists: await courseLists(a.colid, s) }; } catch (x) { if (!x.status) throw x; return { error: x.message }; } })()); const c = cache.get(k); if (c.error) throw fail(c.error); const m = D.material(r, c.lists); value = { ...c.s, ...m.value }; Object.assign(e, m.errors); } catch (x) { if (!x.status) throw x; e.scope = x.message; } const name = text(r.filename); if (!name) e.file = 'Enter the file name'; else if (!Object.hasOwn(D.FILES, (name.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase())) e.file = 'Enter the file name with its ending, like notes.pdf'; else if (!Object.keys(e).length) { const k = [value.academicyear, value.programcode, value.semester, value.coursecode, value.type, value.chapter, name].map(key).join('|'); if (seen.has(k)) e.file = `Same as row ${seen.get(k)}`; else { seen.set(k, r.rowNumber); const bad = await twice(a, value, name); if (bad) e.file = bad; } }
    out.push({ rowNumber: r.rowNumber, academicyear: text(r.academicyear), programcode: text(r.programcode), semester: text(r.semester), ...value, sections: value.sections?.length ? value.sections : uniq(text(r.sections).split(/[,;]/)), coursecode: value.coursecode || text(r.coursecode), chapter: value.chapter || text(r.chapter), type: value.type || text(r.type), filename: name, error: Object.values(e).join('. ') }); }
  return { rows: out };
}));
router.get('/material/file/:id', may('upload', 'download'), run(async (req, a, res) => { const row = await Material.findOne({ _id: oid(req.params.id), colid: a.colid }).lean(); if (!row) throw fail('This file was not found. Refresh the page.', 404); const data = await store.get(row); res.set('Content-Type', row.mime || 'application/octet-stream'); res.set('X-Content-Type-Options', 'nosniff'); res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(row.filename)}`); res.send(data); }));
require('./adminAttendance')(router, { may, run, fail, stop, oid, list, rowsOf, exact, yearsOf, courseLists, scopeQ, STUDENT, by });
require('./onboardingHomework')(router, { may, run, fail, stop, oid, list, rowsOf, exact, yearsOf, courseLists, programOf, needAws, readForm, scopeQ, STUDENT, by });
require('./onboardingMentoring')(router, { may, run, fail, stop, oid, list, rowsOf, exact, people, one, KIND, STUDENT, by });
require('./menuDesk')(router, { may, run, fail, stop, oid, list, rowsOf, exact, yearsOf, needAws, readForm, KIND, STUDENT, by });
require('./menuCampus')(router, { may, run, fail, stop, oid, list, rowsOf, exact, yearsOf, needAws, readForm, people, one, KIND, STUDENT, by });
require('./menuFees')(router, { may, run, fail, stop, oid, list, rowsOf, exact, yearsOf, KIND, by });
require('./menuStudents')(router, { may, run, fail, stop, oid, list, rowsOf, exact, people, one, KIND, by });
require('./menuLeave')(router, { may, run, fail, stop, oid, list, rowsOf, exact, needAws, readForm });
module.exports = router;

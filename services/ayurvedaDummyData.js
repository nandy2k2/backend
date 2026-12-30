// Ayurveda exam dummy data generator. Every record is made by calling the real save handlers of the exam modules as an existing user,
// so dummy data passes the same validation as data typed on the pages. User records are only read. No email is ever sent.
const T = require('./ayurvedaDummyContent'), D = require('./preExamAyurvedaData'), P = require('./preExamAyurvedaRules'), { today } = require('./ayurvedaExamRules');
const User = require('../Models/user'), Run = require('../Models/ayurvedadummyrunds');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const addDays = n => { const d = new Date(`${today()}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const academicYear = (day = today()) => { const y = Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < 6 ? 1 : 0); return `${y}-${String((y + 1) % 100).padStart(2, '0')}`; };

// ---------- Who takes part ----------
const pagePaths = {
  examMarks: '/exam-ayurveda/marks-entry', submitPaper: '/pre-exam-ayurveda/submit-paper', enterMarks: '/ayurveda-marks/enter-marks', practical: '/ayurveda-practical/marks-entry', recheck: '/ayurveda-marks/recheck-marks'
};
const officePages = [
  ['Exam Ayurveda', 'Exams and examiners', '/exam-ayurveda/dashboard'], ['Exam Ayurveda', 'Compare and final marks', '/exam-ayurveda/results'], ['Exam Ayurveda', 'Student marksheets', '/exam-ayurveda/marksheet'],
  ['Pre Exam Ayurveda', 'Approve examiners', '/pre-exam-ayurveda/approve-examiner'], ['Pre Exam Ayurveda', 'Paper selection', '/pre-exam-ayurveda/paper-selection'], ['Pre Exam Ayurveda', 'Internal marks entry', '/pre-exam-ayurveda/internal-marks'], ['Pre Exam Ayurveda', 'Elective marks entry', '/pre-exam-ayurveda/elective-marks'], ['Pre Exam Ayurveda', 'Print hall tickets', '/pre-exam-ayurveda/hall-ticket'],
  ['Ayurveda Post Exam', 'Assessment order', '/post-exam-ayurveda/assessment-order'], ['Ayurveda Post Exam', 'Rechecking allocation', '/post-exam-ayurveda/recheck-allocation'], ['Ayurveda Post Exam', 'Suspicious list (UFM cases)', '/post-exam-ayurveda/ufm'], ['Ayurveda Practical', 'Practical allocation', '/ayurveda-practical/allocation'],
  ['Ayurveda Marks', 'Finalize marks', '/ayurveda-marks/finalize'], ['Ayurveda Marks', 'Grace marks rule', '/ayurveda-marks/grace-rules'], ['Ayurveda Marks', 'Apply grace marks', '/ayurveda-marks/apply-grace'], ['Ayurveda Marks', 'Marksheet', '/ayurveda-marks/marksheet'], ['Ayurveda Marks', 'Marks dashboard', '/ayurveda-marks/dashboard']
];
// The same page access rule as the exam pages use.
async function accessOf(colid, user, paths) {
  if (/^Sysadmin$/i.test(user.role)) return new Set(paths);
  const denied = new Set((await require('../Models/userPageExclusion').findOne({ colid, userid: user._id, role: user.role }).lean())?.denied || []), out = new Set();
  const allowed = /^All$/i.test(user.role) ? new Set(paths) : new Set(await require('../Models/menuaccessds').distinct('path', { colid, role: user.role, path: { $in: paths }, access: 'Allow' }));
  for (const p of paths) if (!denied.has(p) && (allowed.has(p) || await require('./additionalAccess').hasPage({ ...user, colid }, p))) out.add(p);
  return out;
}
async function people(colid) {
  const [staff, students] = await Promise.all([D.staffOf(colid), User.find({ colid, role: /^Student$/i, isdisabled: { $not: /^yes$/i }, status: { $ne: 0 }, regno: { $nin: [null, ''] }, name: { $nin: [null, ''] } }).select('name regno program').sort({ regno: 1 }).limit(200).lean()]);
  const seen = new Set(), pick = students.filter(s => { const k = String(s.regno).trim().toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 5);
  return { staff: staff.filter(u => /^[^\s@]+@[^\s@]+$/.test(String(u.email).trim())), students: pick };
}
// Suggested examiners: the signed-in user first, then roles that can already open the marks entry pages.
async function suggest(colid, staff, actor) {
  const paths = Object.values(pagePaths), open = await require('../Models/menuaccessds').aggregate([{ $match: { colid, path: { $in: paths }, access: 'Allow' } }, { $group: { _id: '$role', n: { $addToSet: '$path' } } }]), by = new Map(open.map(o => [String(o._id), o.n.length]));
  const score = u => (same(u.email, actor.email) ? 100 : /^(All|Sysadmin)$/i.test(u.role) ? paths.length : by.get(u.role) || 0);
  return staff.map((u, i) => ({ u, i, s: score(u) })).sort((a, b) => b.s - a.s || a.i - b.i).slice(0, 3).map(x => String(x.u.email).trim());
}

// ---------- Calls a real page handler without the network ----------
async function call(router, actor, method, path, body = {}) {
  for (const layer of router.stack) {
    if (!layer.route?.methods[method] || !layer.match(path)) continue;
    const params = { ...layer.params }; let status = 200, out;
    const res = { status(c) { status = c; return res; }, json(o) { out = o; return res; }, set: () => res, send: () => res, sendStatus(c) { status = c; return res; } };
    await layer.route.stack[0].handle({ params, body: JSON.parse(JSON.stringify(body)), query: {}, actor, get: () => '' }, res);
    if (status >= 400) throw fail(out?.message || `The step was refused (${status})`, status);
    return JSON.parse(JSON.stringify(out ?? null));
  }
  throw fail(`No page handler for ${path}`, 500);
}
const routers = { exam: () => require('../controllers/ayurvedaExam'), pre: () => require('../controllers/preExamAyurveda'), post: () => require('../controllers/postExamAyurveda') };

// ---------- Marks of the completed exam: [examiner 1, examiner 2] for students 1 to 5 ----------
// Student 3 needs 2 grace marks in the first course, student 4 fails it, student 2 needs a third examiner in the third course.
const MARKS = { PV: [[80, 76], [68, 64], [45, 43], [32, 28], [58, 60]], KS: [[72, 74], [60, 62], [64, 60], [52, 54], [56, 58]], RS: [[82, 80], [50, 72], [58, 62], [54, 56], [60, 58]], YS: [[76, 78], [70, 68], [66, 64], [58, 56], [62, 64]] };
const INTERNAL = { PV: [17, 15, 14, 9, 13], KS: [16, 14, 13, 12, 13], RS: [18, 15, 12, 12, 14], YS: [17, 16, 15, 13, 14] }, PRACTICAL = [[44, 40], [38, 40], [36, 34], [30, 32], [35, 37]];
const mcqOf = pair => Math.max(4, Math.floor(Math.min(...pair) / 5)), THIRD = 66;

function ctx(run, admin) {
  const colid = run.colid, d = run.data, as = i => ({ ...run.staff[i], colid }), t = id => run.students.findIndex(s => s.studentid === String(id));
  const api = (name, actor) => (method, path, body) => call(routers[name](), actor, method, path, body);
  const theory = d.courses?.filter(c => c.coursetype === 'Theory') || [];
  return { run, colid, d, as, t, theory, office: { exam: api('exam', admin), pre: api('pre', admin), post: api('post', admin) }, by: i => ({ exam: api('exam', as(i)), pre: api('pre', as(i)), post: api('post', as(i)) }), examinerOf: actorEmail => run.staff.findIndex(s => same(s.email, actorEmail)), admin };
}
const topicsOf = c => ({ ...T.COURSES.find(x => x.key === c.key), ...c });
const one = (page, exam, code) => `/${page}/exam/${exam}/course/${code}`;

const steps = [
  ['Program and 5 subjects', 'Program master, regulation course map', async c => {
    const { colid, run, d } = c, Master = require('../Models/programmasterds'), Map_ = require('../Models/regulationcoursemapds'), year = academicYear();
    d.academicyear = year;
    d.courses = T.COURSES.map(x => ({ key: x.key, course: x.course, coursecode: `${run.tag}-${x.key}`, coursetype: x.practical ? 'Practical' : 'Theory', deliverytype: x.elective ? 'Elective' : 'Compulsory' }));
    await Master.create({ colid, category: 'Dummy data', course_code: run.program.programcode, course_name: run.program.program, program_type: 'Undergraduate', duration: '5 Years' });
    await Map_.insertMany(d.courses.map(x => ({ colid, academicyear: year, regulation: 'Dummy data', subject: x.course, type: 'Major', semester: T.SEMESTER, ...run.program, course: x.course, coursecode: x.coursecode, coursetype: x.coursetype, deliverytype: x.deliverytype, credit: 4, user: c.admin.email })));
    return '1 program and 5 subjects created';
  }],
  ['Exam Ayurveda: exams and examiners', 'Exam Ayurveda > Exams and examiners', async c => {
    const { d, run, office, colid } = c, Paper = require('../Models/ayurvedaexampaperds'), ids = run.students.map(s => s.studentid), months = require('./ayurvedaExamRules').months;
    const make = async (title, from, to) => { const { exam } = await office.exam('post', '/dashboard/exam/save', { data: { university: 'Dummy Ayurveda University', title, group: 'External', month: months[Number(from.slice(5, 7)) - 1], year: Number(from.slice(0, 4)), startdate: from, enddate: to, formfillingdate: from, fineperday: 50, latefineperday: 100 } }); return exam._id; };
    d.exams = { done: await make(`${run.tag} Completed exam`, addDays(-45), addDays(-30)), open: await make(`${run.tag} Practice exam`, addDays(-10), addDays(20)) }; d.papers = { done: {}, open: {} };
    for (const which of ['done', 'open']) for (const x of c.theory) {
      const { paper } = await office.exam('post', '/dashboard/paper/save', { data: { examid: d.exams[which], academicyear: d.academicyear, ...run.program, semester: T.SEMESTER, course: x.course, coursecode: x.coursecode, startdate: addDays(-30), enddate: addDays(60), passpercent: 50, examiner1: run.staff[0].email, examiner2: run.staff[1].email, examiner3: x.key === 'RS' ? run.staff[2].email : '' } });
      await Paper.updateOne({ _id: paper._id, colid }, { $set: { studentids: ids } }); d.papers[which][x.key] = paper._id;
    }
    return '2 exams, 8 course papers with examiners';
  }],
  ['Exam Ayurveda: marks and final results', 'Exam Ayurveda > My marks entry, Compare and final marks', async c => {
    for (const x of c.theory) {
      const id = c.d.papers.done[x.key];
      for (const slot of x.key === 'RS' ? [0, 1, 2] : [0, 1]) await c.by(slot).exam('post', `/marks-entry/sheet/${id}/save`, { mode: 'question', submit: true, revision: 0, rows: c.run.students.map((s, i) => { const m = MARKS[x.key][i]; return { studentid: s.studentid, regno: s.regno, answers: T.answersFor(slot === 2 ? THIRD : m[slot], mcqOf(m)) }; }) });
      await c.office.exam('post', `/results/paper/${id}/finalise`, { rule: x.key === 'RS' ? 'thirdIfDiff' : 'average12', limitPercent: 15, rounding: 'none' });
    }
    return 'Marks of 4 subjects entered and finalised';
  }],
  ['Pre Exam: exams and schedule', 'Pre Exam Ayurveda > Create exam, Exam schedule', async c => {
    const { d, run, office, colid } = c, Exam = require('../Models/preexamayurvedads'); d.pre = {};
    for (const [which, name, from, to] of [['done', 'Completed exam', -45, -30], ['open', 'Practice exam', -10, 20]]) {
      const { exam } = await office.pre('post', '/create-exam/exam/save', { data: { examname: `${run.tag} ${name}`, examcode: `D${run.tag.slice(5)}${which === 'done' ? 'C' : 'P'}`, academicyear: d.academicyear, ...run.program, semester: T.SEMESTER, startdate: addDays(from), enddate: addDays(to), minattendance: 75 } });
      await Exam.updateOne({ _id: exam._id, colid }, { $set: { studentids: run.students.map(s => s.studentid) } }); d.pre[which] = exam._id;
      for (const [i, x] of d.courses.entries()) await office.pre('post', `/schedule/exam/${exam._id}/schedule/save`, { data: { coursecode: x.coursecode, type: x.coursetype === 'Practical' ? 'Practical' : 'Paper 1', examdate: addDays(from + 1 + i * 2), examtime: '10:00', ...(x.coursetype === 'Practical' ? {} : { examendtime: '13:00' }), percentage: 100 } });
    }
    return '2 exams with 5 scheduled papers each';
  }],
  ['Pre Exam: exam forms, approval and seat numbers', 'Pre Exam Ayurveda > Exam form entry, Confirm students for exam, Seat numbers', async c => {
    const ids = c.run.students.map(s => s.studentid);
    for (const which of ['done', 'open']) {
      const id = c.d.pre[which], remedial = which === 'open' ? [ids[3]] : [];
      await c.office.pre('post', `/exam-form/exam/${id}/roll/add`, { regular: ids.filter(x => !remedial.includes(x)), remedial });
      await c.office.pre('post', `/confirm/exam/${id}/approve`, { ids, reason: 'Dummy data without class attendance' });
      const s = await c.office.pre('get', `/seat-numbers/exam/${id}/seats`); await c.office.pre('post', `/seat-numbers/exam/${id}/seats/generate`, s.suggest);
    }
    return '5 students approved with seat numbers in both exams';
  }],
  ['Pre Exam: paper setters and course files', 'Pre Exam Ayurveda > Invite theory examiner, Invite practical examiner, Approve examiners, Syllabus and paper format', async c => {
    const { d, run, office } = c; d.invites = { done: {}, open: {} };
    for (const which of ['done', 'open']) for (const [i, x] of d.courses.entries()) {
      const id = d.pre[which], { invite } = await office.pre('post', `/${x.coursetype === 'Practical' ? 'invite-examiner' : 'invite-theory-examiner'}/exam/${id}/invites/save`, { data: { coursecode: x.coursecode, email: run.staff[i % 3].email, type: i % 2 ? 'Internal' : 'External', fromdate: addDays(which === 'done' ? -45 : -10), todate: addDays(60), status: 'Sent for approval', notify: false } });
      d.invites[which][x.key] = invite._id;
      if (which === 'done' || x.key !== 'RS') await office.pre('post', `/approve-examiner/approvals/${invite._id}/decide`, { decision: 'Approve', revision: invite.revision });
      const full = topicsOf(x);
      for (const [kind, make] of [['syllabus', T.files.syllabusPdf], ['format', T.files.formatPdf]]) await office.pre('post', `/course-files/exam/${id}/course-files/save`, { coursecode: x.coursecode, kind, file: { name: `${x.coursecode}-${kind}.pdf`, data: (await make(full)).toString('base64') } });
    }
    return '10 paper setters invited (1 waiting for approval), 20 files uploaded';
  }],
  ['Pre Exam: question papers and barcodes', 'Pre Exam Ayurveda > Submit paper, Paper selection, Answer book barcodes', async c => {
    const { d } = c; let papers = 0;
    for (const which of ['done', 'open']) for (const x of c.theory) {
      const setter = d.courses.findIndex(y => y.key === x.key) % 3;
      // In the practice exam only the first paper is submitted; the others are left for the paper setters.
      if (which === 'done' || x.key === 'PV') {
        await c.by(setter).pre('post', `/submit-paper/mine/${d.invites[which][x.key]}/Paper 1/save`, { questions: T.paperFor(topicsOf(x)).questions, submit: true }); papers++;
        if (which === 'done') { const list = await c.office.pre('get', `/paper-selection/exam/${d.pre.done}/papers/${x.coursecode}`), p = list.papers[0]; await c.office.pre('post', `/paper-selection/papers/${p._id}/decide`, { decision: 'Accept', revision: p.revision }); }
      }
      await c.office.pre('post', `/barcodes/exam/${d.pre[which]}/barcodes`, { coursecode: x.coursecode, type: 'Paper 1' });
    }
    return `${papers} question papers submitted, 4 accepted, barcodes created`;
  }],
  ['Pre Exam: internal and elective marks', 'Pre Exam Ayurveda > Internal and Elective marks entry', async c => {
    const enter = async (which, x, submit) => {
      const page = x.deliverytype === 'Elective' ? 'elective-marks' : 'internal-marks', path = `/${page}/exam/${c.d.pre[which]}/marks/${x.coursecode}`, now = await c.office.pre('get', path);
      await c.office.pre('post', `${path}/save`, { maxmarks: 20, submit, revision: 0, entries: Object.fromEntries(now.students.map(s => [s.studentid, { status: 'Present', marks: INTERNAL[x.key][c.t(s.studentid)] }])) });
    };
    for (const x of c.theory) await enter('done', x, true);
    await enter('open', c.theory[0], true); await enter('open', c.theory[1], false);
    return 'Submitted for the completed exam; partly open in the practice exam';
  }],
  ['Post Exam: attendance, answer books and solutions', 'Ayurveda Post Exam > Attendance, Answer sheet upload, Upload solution', async c => {
    const { File } = require('../Models/postexamayurvedads'), { colid, d } = c; let files = 0;
    for (const which of ['done', 'open']) for (const x of d.courses) {
      const examid = d.pre[which], now = await c.office.post('get', one('attendance', examid, x.coursecode)), absent = which === 'open' && x.key === 'KS' ? c.run.students[4].studentid : '';
      if (!now.students.length) continue;
      await c.office.post('post', `${one('attendance', examid, x.coursecode)}/attendance`, { revision: 0, entries: Object.fromEntries(now.students.map(s => [s.studentid, s.studentid === absent ? 'A' : 'P'])) });
      if (x.coursetype === 'Practical') continue;
      const full = topicsOf(x), save = async (kind, studentid, name, data) => { await File.create({ colid, examid, coursecode: x.coursecode, course: x.course, kind, studentid, name, mime: 'application/pdf', size: data.length, store: 'db', data, createdBy: c.admin.email }); files++; };
      await save('solution', '', `${x.coursecode}-solution.pdf`, await T.files.solutionPdf(full, T.paperFor(full).key));
      for (const s of now.students.filter(y => y.studentid !== absent)) for (const part of [1, 2]) await save('answer', s.studentid, `${s.seatno}-book-${part}.pdf`, await T.files.answerPdf(full, s, part));
    }
    return `Attendance saved, ${files} answer books and solutions uploaded`;
  }],
  ['Post Exam: OMR sheets', 'Ayurveda Post Exam > OMR upload', async c => {
    const { File, Omr } = require('../Models/postexamayurvedads'), { colid, d } = c, x = topicsOf(c.theory[0]), key = T.paperFor(x).key; let read = 0;
    for (const which of ['done', 'open']) {
      const examid = d.pre[which], path = one('omr', examid, x.coursecode), where = { colid, examid, coursecode: x.coursecode };
      await c.office.post('post', `${path}/omr/key`, { section: 1, answers: key, targetpaperid: which === 'open' ? d.papers.open.PV : '', revision: 0 });
      for (const s of (await c.office.post('get', path)).students) {
        const answers = T.omrAnswers(key, mcqOf(MARKS.PV[c.t(s.studentid)])), data = await T.files.omrPdf(x, s, answers);
        const f = await File.create({ ...where, course: x.course, kind: 'omr', studentid: s.studentid, name: `${s.seatno}-omr.pdf`, mime: 'application/pdf', size: data.length, store: 'db', data, createdBy: c.admin.email });
        // No AI provider is called: the answers are known, and are confirmed through the normal review step.
        await Omr.create({ ...where, course: x.course, studentid: s.studentid, fileid: String(f._id), provider: 'Dummy data', model: 'none', seatno: s.seatno, answers: answers.map(a => ({ a, sure: true })), status: 'Needs review', reasons: ['Dummy data'], createdBy: c.admin.email });
        await c.office.post('post', `${path}/omr/review`, { studentid: s.studentid, answers }); read++;
      }
    }
    return `${read} OMR sheets marked, no AI used`;
  }],
  ['Post Exam: examiners for the answer books', 'Ayurveda Post Exam > Assessment order', async c => {
    const { d, run } = c;
    for (const which of ['done', 'open']) for (const x of c.theory) {
      const path = one('assessment-order', d.pre[which], x.coursecode), books = (await c.office.post('get', `${path}/order`)).books.map(b => b.studentid), examiners = [0, 1].map(i => ({ slot: i + 1, email: run.staff[i].email, students: books }));
      if (!books.length) continue;
      if (x.key === 'RS') examiners.push({ slot: 3, email: run.staff[2].email, students: books });
      await c.office.post('post', `${path}/order`, { revision: 0, data: { startdate: addDays(-10), enddate: addDays(60), passpercent: 50, examiners } });
    }
    return 'Answer books of both exams allocated to examiners 1, 2 and 3';
  }],
  ['Practical: allocation and marks', 'Ayurveda Practical > Practical allocation, Practical marks entry', async c => {
    const { d, run } = c, x = d.courses.find(y => y.coursetype === 'Practical');
    for (const which of ['done', 'open']) {
      const path = `${one('practical-allocation', d.pre[which], x.coursecode)}/practical`, ids = (await c.office.post('get', path)).students.map(s => s.studentid);
      await c.office.post('post', path, { revision: 0, data: { startdate: addDays(-10), enddate: addDays(60), passpercent: 50, max1: 50, max2: 50, method: 'add', examiners: [0, 1].map(i => ({ slot: i + 1, email: run.staff[i].email, students: ids })) } });
    }
    for (const i of [0, 1]) for (const job of (await c.by(i).post('get', '/practical-marks/practical/mine')).jobs.filter(j => j.coursecode === x.coursecode && j.examname === `${run.tag} Completed exam`)) {
      const { students } = await c.by(i).post('get', `/practical-marks/practical/${job._id}`);
      await c.by(i).post('post', `/practical-marks/practical/${job._id}/save`, { revision: 0, submit: true, entries: Object.fromEntries(students.map(s => [s.studentid, { status: 'Present', marks: PRACTICAL[c.t(s.studentid)][i] }])) });
    }
    return 'Practical marks submitted; the practice exam is open for marks entry';
  }],
  ['Marks: examiners enter marks, then finalize', 'Ayurveda Marks > Enter marks, Finalize marks', async c => {
    const { d } = c, { Order } = require('../Models/postexamayurvedads');
    for (const [which, list] of [['done', c.theory], ['open', c.theory.slice(0, 1)]]) for (const x of list) {
      const order = await Order.findOne({ colid: c.colid, examid: d.pre[which], coursecode: x.coursecode }).lean();
      for (const e of order.examiners) await c.by(c.examinerOf(e.email)).post('post', `/enter-marks/sheet/${e._id}/save`, { mode: 'question', submit: true, revision: 0, rows: e.students.map(id => { const i = c.t(id), m = MARKS[x.key][i]; return { studentid: id, regno: c.run.students[i].regno, answers: T.answersFor(e.slot === 3 ? THIRD : m[e.slot - 1], mcqOf(m)) }; }) });
      await c.office.post('post', `/finalize/paper/${order._id}/finalise`, { rule: x.key === 'RS' ? 'thirdIfDiff' : 'average12', limitPercent: 15, rounding: 'none' });
    }
    return '5 subjects finalised; 3 are left open for marks entry';
  }],
  ['Rechecking and UFM cases', 'Ayurveda Post Exam > Rechecking allocation, Suspicious list', async c => {
    const { d, run } = c, dates = { startdate: addDays(-5), enddate: addDays(60) }, third = run.staff[2].email;
    const give = (which, x, i) => c.office.post('post', `${one('recheck-allocation', d.pre[which], x.coursecode)}/recheck`, { ...dates, email: third, students: [run.students[i].studentid], reason: 'Dummy data: student asked for rechecking' });
    const [first, second] = c.theory;
    await give('done', second, 1);
    const { Recheck } = require('../Models/postexamayurvedads'), r = await Recheck.findOne({ colid: c.colid, examid: d.pre.done }).lean();
    await c.by(2).post('post', `/recheck-marks/sheet/${r._id}/save`, { mode: 'question', submit: true, revision: 0, rows: [{ studentid: run.students[1].studentid, regno: run.students[1].regno, answers: T.answersFor(67, mcqOf(MARKS.KS[1])) }] });
    await give('open', first, 0);
    await c.office.post('post', `${one('ufm', d.pre.done, second.coursecode)}/ufm`, { ids: [run.students[4].studentid], remarks: 'Dummy data: chit found during the exam', hold: true });
    return '1 rechecking submitted, 1 waiting; 1 student on hold';
  }],
  ['Grace marks and marksheets', 'Ayurveda Marks > Grace marks rule, Apply grace marks, Marksheet', async c => {
    const { d, run } = c, x = c.theory[0];
    for (const which of ['done', 'open']) await c.office.post('post', `/grace-rules/exam/${d.pre[which]}/grace-rules`, { revision: 0, overall: 10, courses: c.theory.map(y => ({ coursecode: y.coursecode, max: 5 })) });
    const path = `${one('apply-grace', d.pre.done, x.coursecode)}/grace`, g = await c.office.post('get', path);
    await c.office.post('post', path, { revision: g.revision, entries: Object.fromEntries(g.rows.map(r => [r.studentid, { grace: r.suggested || 0, original: r.original }])) });
    const r = await c.office.post('post', `/marksheet/exam/${d.pre.done}/release`, { ids: run.students.map(s => s.studentid) });
    return `Grace marks saved, ${r.marksheets.length} marksheets released, ${r.held.length} on hold`;
  }],
  ['Final check', 'Marksheets, dashboards and logins', async c => {
    const { run, d } = c, sheets = await c.office.post('get', `/marksheet/exam/${d.pre.done}/marksheets`), old = await c.office.exam('post', '/marksheet/marksheet', { examid: d.exams.done, programcode: run.program.programcode, semester: T.SEMESTER });
    if (sheets.marksheets.length !== 5 || old.marksheets.length !== 5) throw fail('The final check did not find five marksheets');
    run.result = { counts: await counts(run), marksheets: sheets.marksheets.map(m => ({ name: m.name, regno: m.regno, seatno: m.seatno, total: m.total, max: m.max, percentage: m.percentage, result: m.result, status: m.hold ? 'On hold (UFM)' : m.releasedAt ? 'Released' : 'Not released', grace: m.subjects.reduce((t, s) => t + (s.grace || 0), 0) })) };
    return '5 marksheets checked in both exam modules';
  }]
];

// ---------- What was created, and deleting it ----------
function collections(run, examIds, paperIds) {
  const colid = run.colid, post = require('../Models/postexamayurvedads'), pre = require('../Models/preexamayurvedaconductds'), pr = require('../Models/ayurvedapracticalds'), byExam = { colid, examid: { $in: examIds } }, byPaper = { colid, paperid: { $in: paperIds } };
  return [
    ['Marksheets released', post.Marksheet, byExam], ['UFM cases', post.Ufm, byExam], ['Rechecking', post.Recheck, byExam], ['Final marks', post.Result, byExam], ['Examiner marks sheets', post.Sheet, byExam], ['Assessment orders', post.Order, byExam], ['OMR results', post.Omr, byExam], ['OMR answer keys', post.OmrKey, byExam], ['Uploaded files', post.File, byExam], ['Attendance', post.Attendance, byExam],
    ['Grace marks', pr.Grace, byExam], ['Grace rules', pr.GraceRule, byExam], ['Practical marks sheets', pr.PracticalSheet, byExam], ['Practical allocations', pr.PracticalOrder, byExam],
    ['Internal, elective and practical marks', pre.Marks, byExam], ['Barcodes', pre.Barcode, byExam], ['Question papers', pre.Paper, byExam], ['Syllabus and format', pre.CourseFile, byExam], ['Course files', pre.File, byExam], ['Paper setter invites', pre.Invite, byExam], ['Examiner message log', pre.Message, byExam], ['Exam forms', require('../Models/preexamayurvedarollds'), byExam], ['Schedule', require('../Models/preexamayurvedaschedds'), byExam], ['Pre Exam exams', require('../Models/preexamayurvedads'), { colid, _id: { $in: examIds } }],
    ['Exam Ayurveda results', require('../Models/ayurvedaexamresultds'), byPaper], ['Exam Ayurveda marks sheets', require('../Models/ayurvedaexamsheetds'), byPaper], ['Exam Ayurveda papers', require('../Models/ayurvedaexampaperds'), { colid, _id: { $in: paperIds } }]
  ];
}
async function scopeOf(run) {
  const mine = { colid: run.colid, programcode: run.program.programcode }, Pre = require('../Models/preexamayurvedads'), Paper = require('../Models/ayurvedaexampaperds');
  return [(await Pre.find(mine).select('_id').lean()).map(x => String(x._id)), (await Paper.find(mine).select('_id').lean()).map(x => String(x._id))];
}
async function counts(run) { const list = collections(run, ...await scopeOf(run)), out = []; for (const [label, M, where] of list) out.push({ label, count: await M.countDocuments(where) }); return out; }
async function remove(run) {
  const { colid } = run, [examIds, paperIds] = await scopeOf(run), store = require('./examFileStore'), { File } = require('../Models/postexamayurvedads'); let deleted = 0;
  for (const f of await File.find({ colid, examid: { $in: examIds }, store: 's3' }).select('-data').lean()) await store.remove(f);
  for (const [, M, where] of collections(run, examIds, paperIds)) deleted += (await M.deleteMany(where)).deletedCount;
  // The two exams made here carry the unique tag in their title. One that also holds papers of another program is kept.
  const Exam = require('../Models/ayurvedaexamds'), Paper = require('../Models/ayurvedaexampaperds');
  for (const e of await Exam.find({ colid, title: { $in: [`${run.tag} Completed exam`, `${run.tag} Practice exam`] } }).select('_id').lean()) if (!await Paper.exists({ colid, examid: String(e._id) })) deleted += (await Exam.deleteOne({ _id: e._id, colid })).deletedCount;
  deleted += (await require('../Models/regulationcoursemapds').deleteMany({ colid, programcode: run.program.programcode })).deletedCount;
  deleted += (await require('../Models/programmasterds').deleteMany({ colid, course_code: run.program.programcode })).deletedCount;
  await Run.deleteOne({ _id: run._id, colid });
  return deleted;
}

// ---------- Logins ----------
async function logins(run, admin) {
  const { colid, staff } = run, tag = run.tag, k = key => `${tag}-${key}`;
  const tasks = [
    [['Exam Ayurveda', 'My marks entry', pagePaths.examMarks, `Examiner 1: marks of 4 subjects in ${tag} Practice exam`], ['Pre Exam Ayurveda', 'Submit paper', pagePaths.submitPaper, `Write the paper of ${k('YS')}`], ['Ayurveda Marks', 'Enter marks', pagePaths.enterMarks, `Examiner 1: marks of ${k('KS')}, ${k('RS')} and ${k('YS')}`], ['Ayurveda Practical', 'Practical marks entry', pagePaths.practical, `External examiner: practical marks of ${k('DP')}`]],
    [['Exam Ayurveda', 'My marks entry', pagePaths.examMarks, `Examiner 2: marks of 4 subjects in ${tag} Practice exam`], ['Pre Exam Ayurveda', 'Submit paper', pagePaths.submitPaper, `Write the papers of ${k('KS')} and ${k('DP')}`], ['Ayurveda Marks', 'Enter marks', pagePaths.enterMarks, `Examiner 2: marks of ${k('KS')}, ${k('RS')} and ${k('YS')}`], ['Ayurveda Practical', 'Practical marks entry', pagePaths.practical, `Internal examiner: practical marks of ${k('DP')}`]],
    [['Exam Ayurveda', 'My marks entry', pagePaths.examMarks, `Examiner 3: marks of ${k('RS')}`], ['Ayurveda Marks', 'Enter marks', pagePaths.enterMarks, `Examiner 3: marks of ${k('RS')}`], ['Ayurveda Marks', 'Rechecking marks', pagePaths.recheck, `Recheck one answer book of ${k('PV')}`]]
  ];
  const out = [], live = await D.staffOf(colid);
  for (const [i, s] of staff.entries()) {
    const now = live.find(u => String(u._id) === s._id), access = now ? await accessOf(colid, now, tasks[i].map(t => t[2])) : new Set();
    out.push({ who: `Examiner ${i + 1}`, name: s.name, email: s.email, role: now?.role || s.role, active: !!now, tasks: tasks[i].map(([group, page, path, what]) => ({ group, page, path, what, access: access.has(path) })) });
  }
  const access = await accessOf(colid, admin, officePages.map(p => p[2]));
  out.push({ who: 'Exam office (you)', name: admin.name, email: admin.email, role: admin.role, active: true, tasks: officePages.map(([group, page, path]) => ({ group, page, path, what: '', access: access.has(path) })) });
  return out;
}

// ---------- Run ----------
async function start(admin, emails) {
  const colid = admin.colid, { staff, students } = await people(colid), chosen = (Array.isArray(emails) ? emails : []).map(e => staff.find(u => same(u.email, e)));
  if (students.length < 5) throw fail(`Five active users with role Student and a registration number are needed. Found ${students.length}.`);
  if (chosen.length !== 3 || chosen.some(u => !u)) throw fail('Choose three examiners from the staff users');
  if (new Set(chosen.map(u => String(u.email).trim().toLowerCase())).size !== 3) throw fail('Choose three different people as examiners');
  if (await Run.exists({ colid })) throw fail('Dummy data already exists. Delete it before generating again.', 409);
  const Master = require('../Models/programmasterds'), Map_ = require('../Models/regulationcoursemapds'); let tag = '';
  for (let i = 0; i < 20 && !tag; i++) {
    const t = `DUMMY${require('crypto').randomInt(1000, 10000)}`, code = D.exact(`${t}-BAMS`);
    if (!await Master.exists({ colid, course_code: code }) && !await Map_.exists({ colid, programcode: code }) && !await User.exists({ colid, programcode: code })) tag = t;
  }
  if (!tag) throw fail('A free program code could not be found. Try again.', 409);
  await Run.init();
  try { return (await Run.create({ colid, tag, program: { program: T.PROGRAM, programcode: `${tag}-BAMS` }, students: students.map(s => ({ studentid: String(s._id), regno: s.regno, name: s.name })), staff: chosen.map(u => ({ _id: String(u._id), name: u.name || u.email, email: String(u.email).trim(), role: u.role })), createdBy: admin.email })).toObject(); }
  catch (err) { if (err.code === 11000) throw fail('Dummy data is already being generated by someone else.', 409); throw err; }
}
async function next(admin, id) {
  const colid = admin.colid, run = await Run.findOneAndUpdate({ _id: id, colid, status: 'Running', busyAt: null }, { $set: { busyAt: new Date() } }, { new: true }).lean();
  if (!run) { const now = await Run.findOne({ _id: id, colid }).lean(); if (!now) throw fail('This dummy data was deleted', 404); if (now.status === 'Running') throw fail('A step is already running. Wait a moment.', 409); return now; }
  const [title, , work] = steps[run.step], began = Date.now(); let set;
  try {
    const message = await work(ctx(run, admin)), done = [...run.done, { title, message, ms: Date.now() - began }], last = done.length === steps.length;
    set = { data: run.data, done, step: done.length, ...(last ? { status: 'Completed', result: run.result, finishedAt: new Date() } : {}) };
  } catch (err) { console.error('Ayurveda dummy data:', title, err); set = { status: 'Failed', error: `${title}: ${err.message}` }; }
  return Run.findOneAndUpdate({ _id: run._id, colid }, { $set: { ...set, busyAt: null } }, { new: true }).lean();
}
module.exports = { steps, people, suggest, start, next, remove, logins, counts, call, academicYear, ctx, accessOf, scopeOf, collections, addDays };

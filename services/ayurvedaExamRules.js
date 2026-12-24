// Exam Ayurveda: pure rules shared by the API and its tests. No database access here.
const fail = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const groups = ['External', 'Internal', 'Repeater'];

// Default paper pattern from the BAMS UG format: Q1 20 MCQs x 1, Q2 8 short answers x 5, Q3 4 long answers x 10 = 100.
const defaultPattern = [
  { no: 1, title: 'Multiple choice questions', count: 20, marks: 1 },
  { no: 2, title: 'Short answer questions', count: 8, marks: 5 },
  { no: 3, title: 'Long answer questions', count: 4, marks: 10 }
];
const rules = {
  average12: 'Average of examiner 1 and 2',
  thirdIfDiff: 'Average of 1 and 2; if they differ by more than the limit, average of examiner 3 and the closer one',
  best12: 'Best of examiner 1 and 2',
  averageAll: 'Average of all examiners who entered marks',
  bestAll: 'Best of all examiners',
  examiner1: 'Examiner 1 only',
  examiner2: 'Examiner 2 only',
  examiner3: 'Examiner 3 only'
};
const roundings = { none: 'Keep two decimals', nearest: 'Round to nearest whole mark', up: 'Round up', down: 'Round down' };

const validDay = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const text = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const money = (v, label) => { const n = v === '' || v === undefined || v === null ? 0 : Number(v); if (!Number.isFinite(n) || n < 0 || n > 100000) throw fail(`${label} must be between 0 and 100000`); return r2(n); };

function cleanExam(input) {
  const e = { university: text(input.university, 200), title: text(input.title, 150), group: text(input.group), month: text(input.month), year: Number(input.year), startdate: text(input.startdate, 10), enddate: text(input.enddate, 10), formfillingdate: text(input.formfillingdate, 10), fineperday: money(input.fineperday, 'Fine per day'), latefineperday: money(input.latefineperday, 'Late fine per day') };
  if (e.title.length < 3) throw fail('Exam title must have at least 3 characters');
  if (!groups.includes(e.group)) throw fail('Choose an exam group: External, Internal or Repeater');
  if (!months.includes(e.month)) throw fail('Choose the exam month');
  if (!Number.isInteger(e.year) || e.year < 2000 || e.year > 2100) throw fail('Exam year must be between 2000 and 2100');
  for (const [k, label] of [['startdate', 'Start date'], ['enddate', 'End date'], ['formfillingdate', 'Form filling last date']]) if (!validDay(e[k])) throw fail(`${label} must be a valid date`);
  if (e.enddate < e.startdate) throw fail('End date cannot be before the start date');
  if (e.formfillingdate > e.startdate) throw fail('Form filling last date must be on or before the exam start date');
  return e;
}

function cleanPattern(input) {
  const list = Array.isArray(input) && input.length ? input : defaultPattern;
  if (list.length > 10) throw fail('A paper can have at most 10 sections');
  const out = list.map((s, i) => ({ no: i + 1, title: text(s.title, 80) || `Section ${i + 1}`, count: Number(s.count), marks: Number(s.marks) }));
  out.forEach(s => {
    if (!Number.isInteger(s.count) || s.count < 1 || s.count > 100) throw fail(`Section ${s.no}: number of questions must be a whole number from 1 to 100`);
    if (!(s.marks > 0) || s.marks > 100 || r2(s.marks) !== s.marks) throw fail(`Section ${s.no}: marks per question must be between 0.01 and 100`);
  });
  if (out.reduce((t, s) => t + s.count, 0) > 200) throw fail('A paper can have at most 200 questions');
  return out;
}
// attempt: "any N" sections, where only the best N answers count. choice: one question with an OR alternative, marked in one box.
const questions = pattern => pattern.flatMap(s => Array.from({ length: s.count }, (_, i) => ({ key: `${s.no}.${i + 1}`, section: s.no, max: s.marks, ...(s.attempt ? { attempt: s.attempt } : {}), ...(s.choice ? { label: String(s.no) } : {}) })));
const totalOf = pattern => r2(pattern.reduce((t, s) => t + (s.attempt || s.count) * s.marks, 0));
const sumOf = (answers, pattern) => {
  const by = {}; Object.entries(answers).forEach(([k, v]) => { const no = k.split('.')[0]; (by[no] = by[no] || []).push(Number(v)); });
  return r2(Object.entries(by).reduce((t, [no, list]) => { const n = pattern.find(s => String(s.no) === no)?.attempt; return t + (n ? list.sort((a, b) => b - a).slice(0, n) : list).reduce((x, v) => x + v, 0); }, 0));
};

function cleanPaper(input, staff) {
  const p = { academicyear: text(input.academicyear, 9), program: text(input.program, 150), programcode: text(input.programcode, 40), semester: text(input.semester, 20), course: text(input.course, 150), coursecode: text(input.coursecode, 40), startdate: text(input.startdate, 10), enddate: text(input.enddate, 10), passpercent: input.passpercent === '' || input.passpercent === undefined ? 50 : Number(input.passpercent) };
  const m = /^(\d{4})-(\d{2})$/.exec(p.academicyear);
  if (!m || (Number(m[1]) + 1) % 100 !== Number(m[2])) throw fail('Academic year must look like 2025-26');
  for (const [k, label] of [['program', 'Program'], ['programcode', 'Program code'], ['semester', 'Semester'], ['course', 'Course'], ['coursecode', 'Course code']]) if (!p[k]) throw fail(`${label} is required`);
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._/-]*$/.test(p.coursecode)) throw fail('Course code may use letters, numbers, spaces, - _ / or .');
  for (const [k, label] of [['startdate', 'Marks entry start date'], ['enddate', 'Marks entry end date']]) if (!validDay(p[k])) throw fail(`${label} must be a valid date`);
  if (p.enddate < p.startdate) throw fail('Marks entry end date cannot be before the start date');
  if (!(p.passpercent >= 0 && p.passpercent <= 100)) throw fail('Pass percentage must be between 0 and 100');
  p.pattern = cleanPattern(input.pattern);
  p.totalmarks = totalOf(p.pattern);
  const byEmail = new Map((staff || []).map(u => [String(u.email).toLowerCase(), u]));
  p.examiners = [1, 2, 3].map(slot => {
    const email = text(input[`examiner${slot}`], 200).toLowerCase();
    if (!email) return null;
    const u = byEmail.get(email);
    if (!u) throw fail(`Examiner ${slot} must be a staff user of this institution`);
    return { slot, email: u.email, name: u.name || u.email };
  }).filter(Boolean);
  if (!p.examiners.some(e => e.slot === 1)) throw fail('Examiner 1 is required');
  const emails = p.examiners.map(e => e.email.toLowerCase());
  if (new Set(emails).size !== emails.length) throw fail('The same person cannot be two examiners for one paper');
  return p;
}

// Validates one examiner sheet row. Returns { absent, mode, answers, total }.
function cleanEntry(row, pattern, mode) {
  const total = totalOf(pattern);
  if (row.absent === true || row.absent === 'Yes' || /^ab$/i.test(String(row.total ?? '').trim())) return { absent: true, mode, answers: {}, total: null };
  const num = (v, max, label) => {
    if (v === '' || v === undefined || v === null) return null;
    const n = Number(v);
    if (!Number.isFinite(n)) throw fail(`${label}: enter a number`);
    if (n < 0) throw fail(`${label}: marks cannot be negative`);
    if (n > max) throw fail(`${label}: maximum is ${max}`);
    if (Math.round(n * 2) !== n * 2) throw fail(`${label}: use whole or half marks`);
    return n;
  };
  if (mode === 'question') {
    const answers = {};
    for (const q of questions(pattern)) { const v = num(row.answers?.[q.key], q.max, `Question ${q.key}`); if (v !== null) answers[q.key] = v; }
    const keys = Object.keys(answers);
    return { absent: false, mode, answers, total: keys.length ? sumOf(answers, pattern) : null };
  }
  return { absent: false, mode: 'total', answers: {}, total: num(row.total, total, 'Total') };
}

function round(value, how) {
  if (value === null || value === undefined) return null;
  return how === 'nearest' ? Math.round(value) : how === 'up' ? Math.ceil(value - 1e-9) : how === 'down' ? Math.floor(value + 1e-9) : r2(value);
}

// marks: { 1: total|null|'AB', 2: ..., 3: ... } for one student. Returns { final, note, missing }.
function finalFor(marks, rule, { limitPercent = 15, totalmarks = 100, rounding = 'none' } = {}) {
  const val = slot => (typeof marks[slot] === 'number' ? marks[slot] : null);
  const absent = slot => marks[slot] === 'AB';
  const has = slot => val(slot) !== null;
  const avg = list => r2(list.reduce((t, x) => t + x, 0) / list.length);
  const need = slots => slots.filter(s => !has(s) && !absent(s));
  const allAbsent = slots => slots.every(absent);
  let slots = [], value = null, note = '';
  if (rule === 'examiner1' || rule === 'examiner2' || rule === 'examiner3') { const s = Number(rule.slice(-1)); slots = [s]; value = val(s); }
  else if (rule === 'average12' || rule === 'best12' || rule === 'thirdIfDiff') {
    slots = [1, 2];
    if (has(1) && has(2)) {
      value = rule === 'best12' ? Math.max(val(1), val(2)) : avg([val(1), val(2)]);
      if (rule === 'thirdIfDiff' && Math.abs(val(1) - val(2)) > totalmarks * limitPercent / 100) {
        if (!has(3) && !absent(3)) return { final: null, note: `Difference ${r2(Math.abs(val(1) - val(2)))} is above ${limitPercent}%: examiner 3 marks needed`, missing: [3] };
        if (has(3)) { const closer = Math.abs(val(3) - val(1)) <= Math.abs(val(3) - val(2)) ? val(1) : val(2); value = avg([val(3), closer]); note = 'Third evaluation used'; }
      }
    }
  } else if (rule === 'averageAll' || rule === 'bestAll') {
    const got = [1, 2, 3].filter(has);
    slots = got.length ? got : [1];
    if (got.length) value = rule === 'bestAll' ? Math.max(...got.map(val)) : avg(got.map(val));
  } else throw fail('Choose a valid rule');
  if (value === null) {
    if (allAbsent(slots)) return { final: 'AB', note: 'Absent', missing: [] };
    return { final: null, note: 'Marks missing', missing: need(slots) };
  }
  return { final: Math.min(round(value, rounding), totalmarks), note, missing: [] };
}

function summarise(students, sheets, paper, options) {
  const totalmarks = paper.totalmarks, pass = totalmarks * (paper.passpercent ?? 50) / 100;
  return students.map(st => {
    const marks = {};
    for (const slot of [1, 2, 3]) { const e = sheets[slot]?.[String(st._id)]; marks[slot] = !e ? null : e.absent ? 'AB' : e.total; }
    const out = finalFor(marks, options.rule, { ...options, totalmarks });
    const nums = [1, 2, 3].map(s => marks[s]).filter(x => typeof x === 'number');
    const diff = nums.length >= 2 ? r2(Math.max(...nums) - Math.min(...nums)) : null;
    return { studentid: String(st._id), regno: st.regno, name: st.name, m1: marks[1], m2: marks[2], m3: marks[3], diff, flag: diff !== null && diff > totalmarks * (options.limitPercent ?? 15) / 100, final: out.final, note: out.note, missing: out.missing, result: out.final === 'AB' ? 'Absent' : typeof out.final === 'number' ? (out.final >= pass ? 'Pass' : 'Fail') : '' };
  });
}

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const longDate = d => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');
const ordinal = n => ['', 'first', 'second', 'third'][n] || String(n);
const letterNo = (exam, paper, slot) => `EXAM/${exam.year}/${String(paper.coursecode).toUpperCase().replace(/[^A-Z0-9-]+/g, '')}/E${slot}`;

// Examiner allotment letter. Used for the on-screen preview, the printed PDF and the email body.
function letterHtml({ exam, paper, examiner, issued, menu = 'Exam Ayurveda > My marks entry', books, practical }) {
  const role = practical ? practical.role : `Examiner ${examiner.slot}`;
  const rows = [['Examination', `${exam.title} (${exam.group}), ${exam.month} ${exam.year}`], ['Program', `${paper.program} (${paper.programcode})`], ['Semester / Academic year', `${paper.semester} / ${paper.academicyear}`], ['Subject', `${paper.course} (${paper.coursecode})`], ['Maximum marks', practical ? String(paper.totalmarks) : `${paper.totalmarks} (${paper.pattern.map(s => `${s.attempt || s.count} x ${s.marks}`).join(' + ')})`], ['Marks entry window', `${longDate(paper.startdate)} to ${longDate(paper.enddate)}`], ...(books ? [['Answer books allotted', String(books)]] : []), ...(practical ? [['Students allotted', String(practical.students)]] : [])];
  return `<div style="font-family:Georgia,'Times New Roman',serif;color:#111827;max-width:720px;margin:0 auto;padding:8px 4px;line-height:1.55;font-size:14.5px">
<div style="text-align:center;border-bottom:2px solid #0f766e;padding-bottom:10px;margin-bottom:16px"><div style="font-size:21px;font-weight:700;letter-spacing:.02em">${esc(exam.university || 'Examination Section')}</div><div style="font-size:13px;color:#475569;margin-top:2px">Office of the Controller of Examinations</div></div>
<table style="width:100%;font-size:13.5px;margin-bottom:14px"><tr><td>Ref. No.: <b>${esc(letterNo(exam, paper, examiner.slot))}</b></td><td style="text-align:right">Date: <b>${esc(longDate(issued))}</b></td></tr></table>
<p style="margin:0 0 12px">To,<br><b>${esc(examiner.name)}</b><br>${esc(examiner.email)}</p>
<p style="margin:0 0 12px"><b>Subject: Appointment as ${esc(role)} for ${esc(paper.course)} (${esc(paper.coursecode)})</b></p>
<p style="margin:0 0 12px">Dear ${esc(examiner.name)},</p>
<p style="margin:0 0 12px">You are hereby appointed as the <b>${practical ? esc(role) : `${ordinal(examiner.slot)} examiner (Examiner ${examiner.slot})`}</b> for the ${practical ? 'practical examination below' : 'evaluation of answer books of the following examination'}:</p>
<table style="width:100%;border-collapse:collapse;margin:0 0 14px;font-size:13.5px">${rows.map(([k, v]) => `<tr><td style="border:1px solid #cbd5e1;padding:7px 10px;width:36%;background:#f8fafc">${esc(k)}</td><td style="border:1px solid #cbd5e1;padding:7px 10px;font-weight:600">${esc(v)}</td></tr>`).join('')}</table>
<p style="margin:0 0 8px">Please note:</p>
<ol style="margin:0 0 14px;padding-left:22px"><li>Sign in to the ERP and open <b>${esc(menu)}</b> to enter marks${practical ? '' : ' question-wise or as a total'}.</li><li>${books ? 'Enter marks for every allotted answer book' : 'Enter marks for every student or mark them absent'}, then submit before ${esc(longDate(paper.enddate))}.</li><li>Evaluation is strictly confidential. Please do not share marks${practical ? '' : ' or answer books'} with anyone.</li><li>If you are unable to accept this appointment, inform the examination section immediately.</li></ol>
<p style="margin:0 0 36px">Thank you for your cooperation.</p>
<p style="margin:0">Controller of Examinations<br>${esc(exam.university || '')}</p></div>`;
}

// Marksheet rows for one exam, program and semester, built from finalised results.
function marksheets(students, papers, results) {
  const byPaper = new Map(papers.map(p => [String(p._id), p]));
  const res = new Map(results.map(r => [`${r.paperid}|${r.studentid}`, r]));
  return students.map(st => {
    const subjects = papers.map(p => { const r = res.get(`${p._id}|${st._id}`); const pass = r2(p.totalmarks * (p.passpercent ?? 50) / 100); return { paperid: String(p._id), coursecode: p.coursecode, course: p.course, max: p.totalmarks, pass, obtained: r ? r.final : null, result: r ? r.result : p.status === 'Finalised' ? 'Not found' : 'Pending' }; });
    const done = subjects.every(s => s.result === 'Pass' || s.result === 'Fail' || s.result === 'Absent');
    const total = r2(subjects.reduce((t, s) => t + (typeof s.obtained === 'number' ? s.obtained : 0), 0)), max = r2(subjects.reduce((t, s) => t + s.max, 0));
    const result = !done ? 'Incomplete' : subjects.every(s => s.result === 'Absent') ? 'Absent' : subjects.every(s => s.result === 'Pass') ? 'Pass' : 'Fail';
    return { studentid: String(st._id), regno: st.regno, name: st.name, subjects, total, max, percentage: max ? r2((total / max) * 100) : 0, result, failed: subjects.filter(s => s.result !== 'Pass').map(s => s.coursecode) };
  }).filter(m => m.subjects.length && byPaper.size);
}

module.exports = { fail, esc, longDate, letterNo, letterHtml, marksheets, r2, months, groups, defaultPattern, rules, roundings, validDay, today, cleanExam, cleanPattern, cleanPaper, cleanEntry, questions, totalOf, sumOf, finalFor, summarise };

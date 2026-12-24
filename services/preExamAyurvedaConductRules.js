// Pre Exam Ayurveda, exam conduct: pure rules for seat numbers, invites, question papers, files and internal marks (no database access).
const crypto = require('crypto');
const { fail, text, validDay, same, r2 } = require('./preExamAyurvedaRules');
const { defaultPattern } = require('./ayurvedaExamRules');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const day = d => (validDay(d) ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');

// Which regulation course map courses each marks page covers. The three groups never overlap.
const kinds = {
  'internal-marks': { kind: 'Internal', label: 'compulsory theory', match: c => c.coursetype === 'Theory' && c.deliverytype === 'Compulsory' },
  'elective-marks': { kind: 'Elective', label: 'elective theory', match: c => c.coursetype === 'Theory' && c.deliverytype === 'Elective' },
  'practical-marks': { kind: 'Practical', label: 'practical', match: c => c.coursetype === 'Practical' }
};

function seatNumbers(roll, { prefix, start, digits }) {
  prefix = text(prefix, 20); start = Number(start); digits = Number(digits);
  if (!/^[A-Za-z0-9/-]*$/.test(prefix)) throw fail('Prefix can only have letters, numbers, - and /');
  if (!Number.isInteger(start) || start < 1) throw fail('Start number must be a whole number from 1');
  if (!Number.isInteger(digits) || digits < 1 || digits > 8) throw fail('Digits must be from 1 to 8');
  if (String(start + roll.length - 1).length > digits) throw fail(`${digits} digits are not enough for ${roll.length} student(s) starting at ${start}`);
  return [...roll].sort((a, b) => String(a.regno).localeCompare(String(b.regno), undefined, { numeric: true })).map((r, i) => ({ _id: r._id, seatno: prefix + String(start + i).padStart(digits, '0') }));
}
// Next running number for a prefix, so students approved later continue the series.
const nextSeat = (seats, prefix) => seats.reduce((n, s) => { const rest = String(s || '').startsWith(prefix) ? String(s).slice(prefix.length) : ''; return /^\d+$/.test(rest) ? Math.max(n, Number(rest) + 1) : n; }, 1);

function cleanInvite(input, courses, staff) {
  const course = courses.find(c => same(c.coursecode, input.coursecode)), person = staff.find(s => same(s.email, input.email));
  if (!text(input.coursecode)) throw fail('Choose a course');
  if (!course) throw fail(`${text(input.coursecode, 40)} is not a course of this exam`);
  if (!person) throw fail('Choose the paper setter from the list of staff users');
  if (!['External', 'Internal'].includes(input.type)) throw fail('Type must be External or Internal');
  if (!validDay(input.fromdate)) throw fail('From date must be a valid date');
  if (!validDay(input.todate)) throw fail('To date must be a valid date');
  if (input.todate < input.fromdate) throw fail('To date cannot be before the from date');
  if (!['Draft', 'Sent for approval'].includes(input.status)) throw fail('Status must be Draft or Sent for approval');
  return { course: course.course, coursecode: course.coursecode, coursetype: course.coursetype, email: String(person.email).trim().toLowerCase(), name: person.name || person.email, type: input.type, fromdate: input.fromdate, todate: input.todate, status: input.status, notify: input.notify === true };
}

function sniff(buffer) {
  const hex = buffer.subarray(0, 8).toString('hex');
  if (hex.startsWith('25504446')) return ['pdf', 'application/pdf'];
  if (hex.startsWith('89504e47')) return ['png', 'image/png'];
  if (hex.startsWith('ffd8ff')) return ['jpg', 'image/jpeg'];
  if (hex.startsWith('504b0304')) return ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
  if (hex.startsWith('d0cf11e0a1b11ae1')) return ['doc', 'application/msword'];
  return ['', ''];
}
// The type comes from the file's own bytes, never from its name.
function cleanFile(input, allowed, maxMb) {
  const buffer = Buffer.from(String(input?.data || '').replace(/^data:[^,]*,/, ''), 'base64');
  if (!buffer.length) throw fail('Choose a file');
  if (buffer.length > maxMb * 1024 * 1024) throw fail(`The file must be ${maxMb} MB or smaller`);
  const [ext, mime] = sniff(buffer);
  if (!allowed.includes(ext)) throw fail(`Only ${allowed.join(', ').toUpperCase()} files are allowed`);
  const base = text(input.name, 120).replace(/[^\w .()-]/g, '_').replace(/\.[A-Za-z0-9]+$/, '') || 'file';
  return { name: `${base}.${ext}`, mime, size: buffer.length, data: buffer };
}

const isMcq = section => /multiple choice/i.test(section?.title || '');
const defaultInstructions = 'Figures to the right indicate maximum marks for that question.\nAssume suitable data, if required, and mention them clearly.\nDraw neat sketches wherever necessary with pencil.\nUse separate blank paper for rough work.\nDo not make any identification marks on the sheet.';
const blankQuestions = (pattern = defaultPattern) => pattern.flatMap(s => (s.choice ? [String(s.no), `${s.no} OR`] : Array.from({ length: s.count }, (_, i) => `${s.no}.${i + 1}`)).map(no => ({ no, section: s.no, marks: s.marks, text: '', options: isMcq(s) ? ['', '', '', ''] : [], answer: '', images: [] })));
// Rebuilds every question from the pattern, so numbering and marks cannot be changed by the browser.
function cleanQuestions(input, submit, pattern = defaultPattern) {
  const sent = new Map((Array.isArray(input) ? input : []).map(q => [String(q?.no), q]));
  const questions = blankQuestions(pattern).map(q => {
    const s = sent.get(q.no) || {};
    const images = (Array.isArray(s.images) ? s.images : []).map(String).filter(id => /^[a-f0-9]{24}$/i.test(id));
    if (images.length > 4) throw fail(`Question ${q.no}: add at most 4 images`);
    if (String(s.text || '').length > 5000) throw fail(`Question ${q.no}: keep the text within 5000 characters`);
    const answer = q.options.length ? String(s.answer || '').trim().toUpperCase() : '';
    if (answer && !/^[A-D]$/.test(answer)) throw fail(`Question ${q.no}: the right answer must be A, B, C or D`);
    return { ...q, answer, text: String(s.text || '').trim(), options: q.options.map((_, i) => String(s.options?.[i] ?? '').trim().slice(0, 500)), images };
  });
  if (submit) {
    const missing = questions.filter(q => !q.text && !q.images.length).map(q => q.no), options = questions.filter(q => q.options.some(o => !o)).map(q => q.no);
    if (missing.length) throw fail(`Write every question before submitting. Missing: ${missing.join(', ')}`);
    if (options.length) throw fail(`Fill all four options. Missing in: ${options.join(', ')}`);
  }
  return questions;
}

function cleanMarks(body, students, kind) {
  const maxmarks = Number(body.maxmarks);
  if (!(maxmarks > 0 && maxmarks <= 1000)) throw fail('Maximum marks must be more than 0 and at most 1000');
  const allowed = new Map(students.map(s => [s.studentid, s])), entries = {};
  for (const [id, e] of Object.entries(body.entries || {})) {
    const s = allowed.get(id);
    if (!s) throw fail('Some students are not in this course. Reload the page.');
    if (!e?.status) continue;
    if (!['Present', 'Absent', ...(kind === 'Elective' ? ['Not opted'] : [])].includes(e.status)) throw fail(`${s.regno}: choose Present or Absent`);
    const blank = e.marks === '' || e.marks === null || e.marks === undefined, marks = Number(e.marks);
    if (e.status === 'Present' && !blank) {
      if (!Number.isFinite(marks) || marks < 0) throw fail(`${s.regno}: marks must be a number from 0`);
      if (marks > maxmarks) throw fail(`${s.regno}: maximum is ${maxmarks}`);
      if (!Number.isInteger(marks * 2)) throw fail(`${s.regno}: use whole or half marks`);
    }
    entries[id] = { status: e.status, marks: e.status === 'Present' && !blank ? marks : null };
  }
  if (body.submit) {
    if (!students.length) throw fail('There are no students to submit');
    const open = students.filter(s => !entries[s.studentid] || (entries[s.studentid].status === 'Present' && entries[s.studentid].marks === null));
    if (open.length) throw fail(`${open.length} student(s) still have no attendance or marks, for example ${open.slice(0, 3).map(s => s.regno).join(', ')}`);
  }
  return { maxmarks, entries };
}

// Adds internal, elective and practical marks to the external marksheets of Exam Ayurveda.
// The pass percentage applies to the combined total. Draft or missing internal marks keep the subject Pending.
function combineMarksheets(sheets, papers, marks) {
  const byCode = new Map(marks.map(m => [String(m.coursecode).toLowerCase(), m])), external = new Set(papers.map(p => String(p.coursecode).toLowerCase()));
  const passOf = code => papers.find(p => same(p.coursecode, code))?.passpercent ?? 50;
  const practicalOnly = marks.filter(m => m.kind === 'Practical' && !external.has(String(m.coursecode).toLowerCase()));
  const inner = (sheet, id) => { const e = sheet.submitted ? sheet.entries?.[id] : null; return !e ? 'Pending' : e.status === 'Not opted' ? 'Not opted' : e.status === 'Absent' ? 'AB' : e.marks; };
  return sheets.map(m => {
    const subjects = m.subjects.map(s => {
      const sheet = byCode.get(String(s.coursecode).toLowerCase());
      if (!sheet) return { ...s, external: s.obtained, internal: null };
      const internal = inner(sheet, m.studentid), max = r2(s.max + sheet.maxmarks), pass = r2(max * passOf(s.coursecode) / 100), base = { ...s, external: s.obtained, internal, max, pass };
      if (internal === 'Not opted') return null;
      if (!['Pass', 'Fail', 'Absent'].includes(s.result) || internal === 'Pending') return { ...base, obtained: null, result: 'Pending' };
      if (s.result === 'Absent') return base;
      const obtained = r2(Number(s.obtained) + (internal === 'AB' ? 0 : internal));
      return { ...base, obtained, result: obtained >= pass ? 'Pass' : 'Fail' };
    }).filter(Boolean);
    practicalOnly.forEach(sheet => {
      const internal = inner(sheet, m.studentid), pass = r2(sheet.maxmarks * (sheet.passpercent ?? 50) / 100);
      if (internal === 'Not opted') return;
      subjects.push({ paperid: String(sheet._id), coursecode: sheet.coursecode, course: sheet.course, max: sheet.maxmarks, pass, external: null, internal, obtained: internal === 'Pending' ? null : internal, result: internal === 'Pending' ? 'Pending' : internal === 'AB' ? 'Absent' : internal >= pass ? 'Pass' : 'Fail' });
    });
    const done = subjects.length > 0 && subjects.every(s => ['Pass', 'Fail', 'Absent'].includes(s.result));
    const total = r2(subjects.reduce((t, s) => t + (typeof s.obtained === 'number' ? s.obtained : 0), 0)), max = r2(subjects.reduce((t, s) => t + s.max, 0));
    return { ...m, subjects, total, max, percentage: max ? r2((total / max) * 100) : 0, result: !done ? 'Incomplete' : subjects.every(s => s.result === 'Absent') ? 'Absent' : subjects.every(s => s.result === 'Pass') ? 'Pass' : 'Fail', failed: subjects.filter(s => s.result !== 'Pass').map(s => s.coursecode) };
  });
}

// Random 10-digit numbers: they scan well and do not reveal the student on the answer book.
// Six digits keep the Code 39 bars as short as on the university label.
function newCodes(count, taken) {
  const out = new Set();
  while (out.size < count) { const c = String(crypto.randomInt(100000, 1000000)); if (!taken.has(c)) out.add(c); }
  return [...out];
}

function inviteMail(exam, invite, order) {
  const practical = invite.coursetype === 'Practical', role = practical ? 'practical examiner' : 'paper setter';
  const rows = [['Exam', `${exam.examname} (${exam.examcode})`], ['Course', `${invite.course} (${invite.coursecode})`], ['Program', `${exam.program} (${exam.programcode}), semester ${exam.semester}`], ['Appointment', `${invite.type} ${role}`], ['From', day(invite.fromdate)], ['To', day(invite.todate)], ...(order ? [['Exam date', order.dates || 'Not scheduled yet'], ['Attached', order.files || 'No files uploaded yet']] : [])];
  return {
    subject: `${order ? (practical ? 'Practical exam order' : 'Paper setting order') : 'Invitation'}: ${invite.course} (${invite.coursecode}), ${exam.examname}`,
    html: `<!doctype html><html><body style="margin:0;background:#f1f5f9;padding:24px 12px;font-family:Segoe UI,Roboto,Arial,sans-serif;color:#0f172a"><div style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:28px">
<h2 style="margin:0 0 14px;color:#0f766e">${order ? 'Order details' : 'Invitation'}</h2><p>Dear ${esc(invite.name)},</p><p>You have been appointed as ${esc(invite.type.toLowerCase())} ${role} for the examination below.</p>
<table style="width:100%;border-collapse:collapse;font-size:14px">${rows.map(([k, v]) => `<tr><td style="padding:8px 10px;border:1px solid #e2e8f0;color:#64748b;width:34%">${esc(k)}</td><td style="padding:8px 10px;border:1px solid #e2e8f0;font-weight:600">${esc(v)}</td></tr>`).join('')}</table>
<p>Please log in and open <b>Pre Exam Ayurveda &gt; Submit paper</b> to see your courses${practical ? '' : ' and submit the question paper within these dates'}.</p><p>Examination Section</p></div></body></html>`
  };
}
function cancelMail(exam, invite) {
  const rows = [['Exam', `${exam.examname} (${exam.examcode})`], ['Course', `${invite.course} (${invite.coursecode})`], ['From', day(invite.fromdate)], ['To', day(invite.todate)], ['Reason', invite.reason]];
  return {
    subject: `Invitation cancelled: ${invite.course} (${invite.coursecode}), ${exam.examname}`,
    html: `<!doctype html><html><body style="margin:0;background:#f1f5f9;padding:24px 12px;font-family:Segoe UI,Roboto,Arial,sans-serif;color:#0f172a"><div style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:28px">
<h2 style="margin:0 0 14px;color:#b91c1c">Invitation cancelled</h2><p>Dear ${esc(invite.name)},</p><p>Your appointment as ${esc(String(invite.type).toLowerCase())} ${invite.coursetype === 'Practical' ? 'practical examiner' : 'paper setter'} for the examination below has been cancelled. No further action is needed.</p>
<table style="width:100%;border-collapse:collapse;font-size:14px">${rows.map(([k, v]) => `<tr><td style="padding:8px 10px;border:1px solid #e2e8f0;color:#64748b;width:34%">${esc(k)}</td><td style="padding:8px 10px;border:1px solid #e2e8f0;font-weight:600">${esc(v)}</td></tr>`).join('')}</table>
<p>Examination Section</p></div></body></html>`
  };
}
// Checks what the user typed before anything reaches Ping. Ten digits are taken as an Indian number, as Ping sending does elsewhere.
function cleanWhatsapp(input, template) {
  let phone = String(input.phone || '').replace(/[\s()+-]/g, '');
  if (/^\d{10}$/.test(phone)) phone = `91${phone}`;
  if (!/^[1-9]\d{9,14}$/.test(phone)) throw fail('Enter a valid WhatsApp number, with country code when it is not Indian');
  if (!template) throw fail('Choose an active Ping template');
  const language = text(input.language, 10) || 'en', values = (Array.isArray(input.values) ? input.values : []).map(v => String(v ?? '').trim());
  if (!/^[a-z]{2,3}(_[A-Za-z]{2,4})?$/.test(language)) throw fail('Language code must look like en or en_US');
  if (values.length !== Number(template.noofvariables || 0) || values.some(v => !v)) throw fail('Fill every value of the template');
  if (values.some(v => v.length > 1000 || /[\n\t]| {5,}/.test(v))) throw fail('Template values can have at most 1000 characters and no line breaks');
  return { phone, language, values };
}
module.exports = { cancelMail, cleanWhatsapp, kinds, seatNumbers, nextSeat, cleanInvite, cleanFile, isMcq, defaultInstructions, blankQuestions, cleanQuestions, cleanMarks, combineMarksheets, newCodes, inviteMail, day };

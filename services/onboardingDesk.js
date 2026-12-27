// Rules of the Onboarding desk pages. Every clean function returns { value, errors } with one message for each field.
const crypto = require('crypto'), { text, key, uniq } = require('./studentMasters');
const LEVELS = ['UG', 'PG', 'PhD'], TYPES = ['Study material', 'Assignment', 'Test paper', 'Answerbook', 'Work sheet'], MAX = 99999999;
const long = v => (typeof v === 'string' ? v.trim() : '');
const todayIndia = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const dayOf = v => { const d = v ? new Date(v) : null; return d && !Number.isNaN(+d) ? new Date(+d + 330 * 60000).toISOString().slice(0, 10) : ''; };
// 2026-12-31, 31/12/2026, 31-12-2026 or an Excel date number. '' when empty, null when it is not a date.
function day(v) {
  const s = text(v); if (!s) return '';
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/), iso = /^\d{5}(\.\d+)?$/.test(s) ? new Date(Math.round((Math.floor(Number(s)) - 25569) * 86400000)).toISOString().slice(0, 10) : m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : s.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || (!m && s.length > 10 && !/^\d{4}-\d{2}-\d{2}T/.test(s) && !/^\d{5}/.test(s))) return null;
  const d = new Date(`${iso}T00:00:00Z`); return Number.isNaN(+d) || d.toISOString().slice(0, 10) !== iso || iso < '1950-01-01' || iso > '2100-12-31' ? null : iso;
}
const dateField = (e, field, v, label, required = true) => { const d = day(v); if (d === null) e[field] = `${label} is not a valid date`; else if (!d && required) e[field] = `Enter the ${label.toLowerCase()}`; return d || ''; };
const daysBetween = (from, to) => Math.round((new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 86400000) + 1;
const number = v => { const s = String(['string', 'number'].includes(typeof v) ? v : '').replace(/[,₹\s]/g, ''); return s && /^\d+(\.\d+)?$/.test(s) ? Math.round(Number(s) * 100) / 100 : NaN; };
const words = (e, field, v, label, max) => { const s = text(v); if (!s) e[field] = `Enter the ${label}`; else if (s.length > max) e[field] = `Use at most ${max} letters`; else if (/^sample/i.test(s)) e[field] = 'This is the sample row. Replace it with your own data.'; return s; };

function duty(b = {}) {
  const e = {}, level = LEVELS.find(l => key(l) === key(b.level).replace(/\./g, '')) || ''; if (!level) e.level = 'Choose UG, PG or PhD';
  const particular = words(e, 'particular', b.particular, 'particular', 150), base = words(e, 'base', b.base, 'base', 100), charge = number(b.charge), blank = text(b.minimum) === '', minimum = blank ? 0 : number(b.minimum);
  if (!(charge > 0 && charge <= MAX)) e.charge = 'Enter a charge above 0'; if (!(minimum >= 0 && minimum <= MAX)) e.minimum = 'Enter 0 or more';
  return { value: { level, particular, base, charge: charge || 0, minimum: minimum || 0, uniquekey: [level, particular, base].map(key).join('|') }, errors: e };
}
// m: { programs, semesters } from the masters.
function batch(b = {}, m) {
  const e = {}, r = text(b.programcode) || text(b.program) ? require('./studentMasters').findProgram(b, m) : { error: 'Choose the program' }; if (r.error) e.program = r.error;
  const semester = m.semesters.find(s => key(s) === key(b.semester)) || ''; if (!semester) e.semester = text(b.semester) ? `"${text(b.semester)}" is not in Semester master` : 'Choose the Year/Semester';
  const name = words(e, 'batch', b.batch, 'batch name', 60), p = r.program || {};
  return { value: { program: p.program || text(b.program), programcode: p.programcode || text(b.programcode), semester: semester || text(b.semester), batch: name, uniquekey: [p.programcode, semester, name].map(key).join('|') }, errors: e };
}
const scopeOf = s => ({ academicyear: text(s.academicyear), program: text(s.program) || text(s.programcode), programcode: text(s.programcode), semester: text(s.semester) });
const sameScope = (a, b) => ['academicyear', 'programcode', 'semester'].every(f => key(a[f]) === key(b[f]));
// students: the students found for this request; asked: how many were chosen; teachers: Map of email to name.
function leave(b = {}, students, missing, teachers, old) {
  const e = {}, value = { reason: words(e, 'reason', b.reason, 'reason', 500), from: dateField(e, 'from', b.from, 'From date'), to: dateField(e, 'to', b.to, 'To date') };
  if (missing.length) e.students = `Not found: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ` and ${missing.length - 5} more` : ''}`; else if (!students.length) e.students = 'Choose at least one student'; else if (students.length > 200) e.students = 'Choose at most 200 students';
  const kept = new Set((old?.students || []).map(s => s.id)), fresh = students.filter(s => !kept.has(String(s._id))), want = text(b.programcode) || text(b.academicyear) || text(b.semester) ? b : old || students[0];
  if (!e.students && fresh.some(s => !sameScope(s, want))) e.students = 'All students must be of the same academic year, program and semester';
  Object.assign(value, old && !fresh.length ? scopeOf(old) : scopeOf(fresh[0] || want || {}));
  value.students = students.map(s => ({ id: String(s._id), name: text(s.name), regno: text(s.regno) }));
  if (!e.from && !e.to) { if (value.to < value.from) e.to = 'To date must not be before From date'; else { value.days = daysBetween(value.from, value.to); if (value.days > 366) e.to = 'A request can be for at most 366 days'; } }
  const mail = key(b.teacheremail); if (!mail) e.teacheremail = 'Choose the teacher'; else if (!teachers.has(mail)) e.teacheremail = `${text(b.teacheremail)} is not a user with role Faculty`; else Object.assign(value, { teacheremail: teachers.get(mail).email, teacher: teachers.get(mail).name });
  return { value, errors: e };
}
function remark(b = {}, s, old) {
  const e = {}, date = dateField(e, 'date', b.date, 'Remark date'); if (date > todayIndia()) e.date = 'The remark date cannot be in the future';
  const said = long(b.remark); if (!said) e.remark = 'Enter the remark'; else if (said.length > 1000) e.remark = 'Use at most 1000 letters'; else if (/^sample/i.test(said)) e.remark = 'This is the sample row. Replace it with your own data.';
  if (!s) e.student = text(b.regno) ? `${text(b.regno)} is not a student` : 'Choose the student';
  else if (!old && text(b.programcode) && (!sameScope(s, b) || (text(b.section) && key(b.section) !== key(s.section)))) e.student = 'This student is not in the selected class';
  const same = old && s && old.studentid === String(s._id);
  return { value: { ...(same ? { ...scopeOf(old), section: old.section } : s ? { ...scopeOf(s), section: text(s.section) } : {}), studentid: s ? String(s._id) : '', student: text(s?.name), regno: text(s?.regno), date, remark: said, uniquekey: s ? `${s._id}|${date}|${crypto.createHash('sha1').update(key(said)).digest('hex')}` : '' }, errors: e };
}
// GR numbers: rows of one save, students found (Map by id) and the numbers held by students outside this save (Map).
function gr(rows, students, held) {
  const errors = {}, seen = new Map(), out = [];
  rows.forEach((r, i) => {
    const id = text(r?.id), s = students.get(id), e = {}; if (!s) e.row = 'This student was not found. Refresh the page.';
    const grno = text(r?.grno), k = key(grno); if (!grno) e.grno = 'Enter the GR no'; else if (grno.length > 40) e.grno = 'Use at most 40 letters'; else if (/^sample/i.test(grno)) e.grno = 'Replace the sample GR no'; else if (seen.has(k)) e.grno = `Same GR no as ${seen.get(k)}`; else if (held.has(k)) e.grno = `Already given to ${held.get(k)}`; else seen.set(k, s?.name || `row ${i + 1}`);
    const adddate = dateField(e, 'adddate', r?.adddate, 'Add date', false), joiningdate = dateField(e, 'joiningdate', r?.joiningdate, 'Joining date', false);
    out.push({ id, grno, adddate, joiningdate }); for (const [f, m] of Object.entries(e)) errors[`${id}.${f}`] = m;
  });
  return { rows: out, errors };
}
const FILES = { pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', txt: 'text/plain', zip: 'application/zip', mp4: 'video/mp4' };
// The content must fit the extension, so a renamed program is refused.
function file(f) {
  if (!f?.buffer?.length) return { error: 'Choose a file' };
  const raw = Buffer.from(f.originalname || '', 'latin1').toString('utf8'), name = (raw.includes('\ufffd') ? f.originalname : raw).replace(/^.*[\\/]/, '').replace(/[\u0000-\u001f"<>|]/g, '_').slice(-150), ext = (name.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase(), b = f.buffer, hex = b.subarray(0, 8).toString('hex');
  if (!FILES[ext]) return { error: `Files of type .${ext || '?'} cannot be uploaded` };
  const ok = /^(docx|pptx|xlsx|zip)$/.test(ext) ? hex.startsWith('504b') : /^(doc|ppt|xls)$/.test(ext) ? hex === 'd0cf11e0a1b11ae1' : ext === 'pdf' ? b.subarray(0, 1024).includes('%PDF') : ext === 'png' ? hex === '89504e470d0a1a0a' : /^jpe?g$/.test(ext) ? hex.startsWith('ffd8ff') : ext === 'mp4' ? b.subarray(4, 8).toString() === 'ftyp' : !b.subarray(0, 4096).includes(0);
  return ok ? { name, mime: FILES[ext], data: b } : { error: `${name} is damaged, or is not really a .${ext} file` };
}
// ctx: { courses, chapters, sections } of the chosen year, program and semester.
function material(b = {}, ctx) {
  const e = {}, course = ctx.courses.find(c => key(c.coursecode) === key(b.coursecode)); if (!course) e.course = text(b.coursecode) ? `${text(b.coursecode)} is not a course of this program and semester` : 'Choose the course';
  const wanted = uniq((Array.isArray(b.sections) ? b.sections : text(b.sections).split(/[,;]/))), sections = wanted.map(w => ctx.sections.find(s => key(s) === key(w))), bad = wanted.filter((w, i) => !sections[i]); if (!wanted.length) e.sections = 'Choose at least one section'; else if (bad.length) e.sections = `Section ${bad.join(', ')} is not in Section master for this program and semester`;
  const all = course ? ctx.chapters.filter(c => key(c.coursecode) === key(course.coursecode)) : [], hits = all.filter(c => key(c.chapter) === key(b.chapter) && (!text(b.module) || key(c.module) === key(b.module)) && (!text(b.unit) || key(c.unit) === key(b.unit))), chapter = hits[0];
  if (course && !chapter) e.chapter = !all.length ? 'This course has no chapters in Syllabus entry new' : text(b.chapter) ? 'This chapter is not in Syllabus entry new' : 'Choose the chapter';
  const type = TYPES.find(t => key(t) === key(b.type)) || ''; if (!type) e.type = 'Choose the material type'; const note = long(b.note); if (note.length > 1000) e.note = 'Use at most 1000 letters';
  return { value: { course: text(course?.course), coursecode: text(course?.coursecode), sections: sections.filter(Boolean), unit: text(chapter?.unit), module: text(chapter?.module), chapter: long(chapter?.chapter), type, note }, errors: e };
}
module.exports = { LEVELS, TYPES, FILES, MAX, text, key, uniq, day, dayOf, todayIndia, daysBetween, number, duty, batch, leave, remark, gr, file, material, scopeOf, sameScope };

// Attendance figures of Faculty dashboard 3 and Academic coordinator dashboard 2. Pure functions, no database.
// A student is short when a course is below the minimum percentage, and at risk when short or absent from the last classes in a row.
const text = v => String(v ?? '').trim(), key = v => text(v).toLowerCase();
const DEFAULTS = { minimum: 75, streak: 3 }, MARKS = { name: 'Student name', regno: 'Registration number', program: 'Program', courses: 'Courses below the minimum', percentage: 'Attendance percentage', present: 'Classes attended', held: 'Classes held', absent: 'Classes missed in a row', minimum: 'Minimum percentage', institution: 'Institution name', sender: 'Your name' };
const TOKEN = /\{\{\s*([^{}]*?)\s*\}\}/g, fail = (message, errors) => Object.assign(Error(message), { status: 400, extra: errors ? { errors } : undefined });
const percent = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
// 9:05 AM, 14:30 and 14:30-15:30 sort correctly as text once they have this form
const clock = v => { const m = text(v).match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?/i); if (!m) return ''; let h = Number(m[1]) % 24; if (/pm/i.test(m[3] || '') && h < 12) h += 12; if (/am/i.test(m[3] || '') && h === 12) h = 0; return `${String(h).padStart(2, '0')}:${m[2]}`; };
const day = v => { const s = text(v), m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };
const studentKey = r => (r.studentid ? String(r.studentid) : text(r.regno) ? `r:${key(r.regno)}` : '');
function settings(q = {}) {
  const read = (f, min, max, whole, label) => { if (text(q[f]) === '') return DEFAULTS[f]; const n = Number(q[f]); if (!Number.isFinite(n) || n < min || n > max || (whole && !Number.isInteger(n))) throw fail(`${label} must be ${min} to ${max}`, { [f]: `Enter ${min} to ${max}` }); return n; };
  const out = { minimum: read('minimum', 1, 100, false, 'Minimum attendance'), streak: read('streak', 1, 30, true, 'Classes missed in a row') };
  for (const f of ['from', 'to']) { out[f] = text(q[f]); if (out[f] && (day(out[f]) !== out[f] || Number.isNaN(Date.parse(out[f])))) throw fail('Choose a valid date', { [f]: 'Choose a valid date' }); }
  if (out.from && out.to && out.to < out.from) throw fail('The end date must be on or after the start date', { to: 'Must be on or after the start date' }); return out;
}
// Collects attendance rows one at a time, so a whole year never has to be held as documents.
function collector({ from, to } = {}) {
  const students = new Map();
  return {
    add(r) {
      const id = studentKey(r), date = day(r.localclassdate || r.classdate); if (!id || (from && date < from) || (to && date > to)) return;
      let s = students.get(id); if (!s) students.set(id, s = { id, name: text(r.student), regno: text(r.regno), program: text(r.program), programcode: text(r.programcode), semester: text(r.semester), section: text(r.section), marks: new Map() });
      if (!s.section && text(r.section)) s.section = text(r.section);
      // Regular and supplementary attendance of one class count once: present in either is present.
      const at = String(r.classid || `${date}|${r.coursecode}|${r.localclasstime || r.classtime}`), old = s.marks.get(at), present = Number(r.attendance) ? 1 : 0;
      if (old) old.present = Math.max(old.present, present); else s.marks.set(at, { at: `${date} ${clock(r.localclasstime || r.classtime)}`, date, present, code: text(r.coursecode), course: text(r.course), programcode: text(r.programcode), semester: text(r.semester), section: text(r.section) });
    },
    result: opts => summarise([...students.values()], { ...DEFAULTS, ...opts })
  };
}
function summarise(list, { minimum, streak }) {
  const courses = new Map(), weeks = new Map(), classes = new Set(); let held = 0, present = 0;
  const students = list.map(({ marks, ...s }) => {
    const all = [...marks.entries()].map(([id, m]) => ({ id, ...m })).sort((a, b) => a.at.localeCompare(b.at)), own = new Map();
    for (const m of all) {
      const ck = `${key(m.programcode)}|${key(m.semester)}|${key(m.code)}`; classes.add(m.id); held++; present += m.present;
      const mine = own.get(ck) || { key: ck, code: m.code, course: m.course || m.code, held: 0, present: 0 }; mine.held++; mine.present += m.present; own.set(ck, mine);
      const c = courses.get(ck) || { key: ck, code: m.code, course: m.course || m.code, programcode: m.programcode, semester: m.semester, classes: new Set(), held: 0, present: 0, students: 0, short: 0 }; c.classes.add(m.id); c.held++; c.present += m.present; courses.set(ck, c);
      if (m.date) { const d = new Date(`${m.date}T00:00:00Z`); if (!Number.isNaN(d.getTime())) { d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); const w = d.toISOString().slice(0, 10), x = weeks.get(w) || { week: w, held: 0, present: 0 }; x.held++; x.present += m.present; weeks.set(w, x); } }
    }
    let missed = 0; for (let i = all.length - 1; i >= 0 && !all[i].present; i--) missed++;
    const mine = [...own.values()].map(c => ({ ...c, percentage: percent(c.present, c.held) })), got = mine.reduce((n, c) => n + c.present, 0);
    for (const c of mine) { const x = courses.get(c.key); x.students++; if (c.percentage < minimum) x.short++; }
    const short = mine.filter(c => c.percentage < minimum).sort((a, b) => a.percentage - b.percentage), last = [...all].reverse().find(m => m.present);
    return { ...s, held: all.length, present: got, percentage: percent(got, all.length), streak: missed, lastpresent: last?.date || '', courses: mine, short: short.map(c => c.key), reasons: [...(missed >= streak ? ['absent'] : []), ...(short.length ? ['short'] : [])] };
  });
  return { minimum, streak, classes: classes.size, held, present, percentage: percent(present, held), students: students.length, short: students.filter(s => s.short.length).length, absent: students.filter(s => s.streak >= streak).length, risk: students.filter(s => s.reasons.length).length,
    courses: [...courses.values()].map(({ classes: k, ...c }) => ({ ...c, classes: k.size, percentage: percent(c.present, c.held) })).sort((a, b) => a.percentage - b.percentage), weeks: [...weeks.values()].sort((a, b) => a.week.localeCompare(b.week)).slice(-16).map(w => ({ week: w.week, percentage: percent(w.present, w.held) })), rows: students };
}

/* ---------- messages ---------- */
function values(s, { minimum, institution, sender }) {
  const low = s.courses.filter(c => s.short.includes(c.key)).map(c => `${c.course} (${c.percentage}%)`);
  return { name: s.name, regno: s.regno, program: s.program || s.programcode, courses: (low.length ? low : s.courses.map(c => c.course)).join(', '), percentage: `${s.percentage}%`, present: String(s.present), held: String(s.held), absent: String(s.streak), minimum: `${minimum}%`, institution, sender };
}
const unknown = s => [...s.matchAll(TOKEN)].map(m => m[1]).find(t => !(key(t) in MARKS));
const fill = (s, v) => s.replace(TOKEN, (_, t) => v[key(t)] ?? '');
function cleanEmail(b = {}) {
  const value = { subject: text(b.subject).replace(/\s+/g, ' '), body: text(b.body).replace(/\r\n/g, '\n'), mailtype: text(b.mailtype), configid: text(b.configid) }, errors = {};
  if (!value.subject) errors.subject = 'Enter the subject'; else if (value.subject.length > 200) errors.subject = 'Use at most 200 characters'; else if (unknown(value.subject)) errors.subject = `{{${unknown(value.subject)}}} is not a valid detail`;
  if (value.body.length < 10) errors.body = 'Enter the message'; else if (value.body.length > 5000) errors.body = 'Use at most 5,000 characters'; else if (unknown(value.body)) errors.body = `{{${unknown(value.body)}}} is not a valid detail`;
  if (value.mailtype && (!['legacy', 'smtp'].includes(value.mailtype) || !/^[a-f\d]{24}$/i.test(value.configid))) errors.sender = 'Choose the sender from the list';
  if (Object.keys(errors).length) throw fail(Object.values(errors)[0], errors); return value;
}
function cleanWhatsapp(b = {}) {
  const value = { configid: text(b.configid), templateid: text(b.templateid), language: text(b.language) || 'en', values: (Array.isArray(b.values) ? b.values : []).map(text) }, errors = {};
  for (const [f, m] of [['configid', 'Choose the Ping configuration'], ['templateid', 'Choose the template']]) if (!/^[a-f\d]{24}$/i.test(value[f])) errors[f] = m;
  if (!/^[a-z]{2,3}(_[A-Za-z]{2,4})?$/.test(value.language)) errors.language = 'Use a code such as en or en_US';
  value.values.forEach((v, i) => { if (!v) errors[`value${i}`] = 'Fill this value'; else if (unknown(v)) errors[`value${i}`] = `{{${unknown(v)}}} is not a valid detail`; });
  if (Object.keys(errors).length) throw fail(Object.values(errors)[0], errors); return value;
}
const isEmail = v => /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(text(v)), phone = v => { const d = text(v).replace(/[\s()+-]/g, ''); return /^\d{10}$/.test(d) ? `91${d}` : /^[1-9]\d{10,14}$/.test(d) ? d : ''; };
// Who gets the message: the student, a parent, or both.
function contacts(u, channel, to) {
  const list = channel === 'email' ? { Student: [u.email], Parent: [u.guardianemail] } : { Student: [u.phone], Parent: [u.guardianmobile, u.fathermobile, u.mothermobile] }, ok = channel === 'email' ? v => (isEmail(v) ? text(v) : '') : phone;
  return (to === 'both' ? ['Student', 'Parent'] : [to === 'parent' ? 'Parent' : 'Student']).map(recipient => ({ recipient, address: list[recipient].map(ok).find(Boolean) || '' }));
}
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mail = (m, v) => { const body = fill(m.body, v), subject = fill(m.subject, v).replace(/\s+/g, ' ').trim(); return { subject, text: body, html: `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Roboto,Arial,sans-serif;color:#0f172a"><div style="max-width:600px;margin:24px auto;background:#fff;border:1px solid #e2e8f0;border-radius:18px;overflow:hidden"><div style="padding:22px 28px;background:#4f46e5;color:#fff;font-size:19px;font-weight:700">${esc(v.institution || subject)}</div><div style="padding:26px 28px;font-size:15px;line-height:1.65">${esc(body).replace(/\n/g, '<br>')}</div></div></body></html>` }; };
module.exports = { DEFAULTS, MARKS, settings, collector, values, fill, cleanEmail, cleanWhatsapp, contacts, mail, studentKey, text, key };

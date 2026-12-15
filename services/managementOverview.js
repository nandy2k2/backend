const BUCKETS = ['Not yet overdue', '1–30 days', '31–60 days', '61–90 days', '91–180 days', 'Over 180 days', 'Due date missing'];
const text = v => String(v ?? '').trim();
function day(value) {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
function aging(row, asof) {
  const due = day(row.duedate);
  if (!due) return { aging: BUCKETS[6], overdueDays: null };
  const days = Math.round((Date.parse(asof) - Date.parse(due)) / 86400000);
  return { aging: BUCKETS[days <= 0 ? 0 : days <= 30 ? 1 : days <= 60 ? 2 : days <= 90 ? 3 : days <= 180 ? 4 : 5], overdueDays: Math.max(0, days) };
}
const paise = value => Number.isFinite(Number(value)) ? Math.round(Number(value) * 100) : 0;
const sum = rows => rows.reduce((n, r) => n + paise(r.balance), 0) / 100;
function report({ users, programs, ledger }, filters = {}) {
  const asof = filters.asof || day(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asof) || !Number.isFinite(Date.parse(asof)) || new Date(asof).toISOString().slice(0, 10) !== asof) throw Error('Select a valid aging date');
  const scope = row => (!filters.institution || text(row.institution) === filters.institution) && (!filters.programcode || text(row.programcode) === filters.programcode);
  const students = users.filter(u => /^student$/i.test(text(u.role)) && scope(u) && (!filters.academicyear || u.academicyear === filters.academicyear) && (!filters.semester || u.semester === filters.semester));
  const faculties = users.filter(u => /^faculty$/i.test(text(u.role)) && (!filters.institution || text(u.institution) === filters.institution));
  const uniquePrograms = [...new Map(programs.filter(p => (text(p.programcode) || text(p.program)) && scope(p) && (!filters.academicyear || p.year === filters.academicyear)).map(p => [`${text(p.institution)}|${text(p.programcode) || text(p.program)}`, p])).values()];
  const byRegno = new Map();
  for (const u of users.filter(u => /^student$/i.test(text(u.role)) && text(u.regno))) {
    const key = text(u.regno); byRegno.set(key, byRegno.has(key) ? null : u);
  }
  const fees = ledger.map(r => {
    const u = byRegno.get(text(r.regno));
    return { ...r, institution: text(r.institution) || text(u?.institution), ...aging(r, asof) };
  }).filter(r => scope(r) && (!filters.academicyear || r.academicyear === filters.academicyear) && (!filters.semester || r.semester === filters.semester) && !r.feetransferretired);
  const outstanding = fees.filter(r => paise(r.balance) > 0), credits = fees.filter(r => paise(r.balance) < 0);
  const buckets = BUCKETS.map(label => { const rows = outstanding.filter(r => r.aging === label); return { label, count: rows.length, amount: sum(rows) }; });
  const group = (rows, key, money = false) => [...rows.reduce((map, r) => { const label = text(r[key]) || 'Not specified'; const value = map.get(label) || { label, count: 0, amount: 0 }; value.count++; value.amount += money ? paise(r.balance) : 0; map.set(label, value); return map; }, new Map()).values()].map(r => ({ ...r, amount: r.amount / 100 })).sort((a, b) => money ? b.amount - a.amount : b.count - a.count);
  return { asof, summary: { students: students.length, faculties: faculties.length, programs: uniquePrograms.length, due: sum(outstanding), overdue: sum(outstanding.filter(r => r.overdueDays > 0)), credits: -sum(credits) }, students, faculties, programs: uniquePrograms, fees: outstanding, aging: buckets, studentPrograms: group(students, 'programcode'), facultyDepartments: group(faculties, 'department'), feePrograms: group(outstanding, 'programcode', true) };
}
module.exports = { report, aging, day, BUCKETS };

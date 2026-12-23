// Pending fees report (Fees dashboard admin > Fees reports > Fees without ledger).
// Pending = past due balances in the student ledger + fee structure rows that apply to the student but are not in the ledger.
const Ledger = require('../Models/ledgerstud');
const Fees = require('../Models/fees');
const User = require('../Models/user');
const DateSetup = require('../Models/feesdatesetupds');
const { matches, studentCategory, feeFits } = require('./feesCollection');
const R = require('./feesReports');

const { text, money, fail } = R;
const DAY = 86400000, STUDENTS = 15000, ITEMS = 60000, NONE = 'Not specified';
const low = v => text(v).toLowerCase();
const STUDENT_FILTERS = ['academicyear', 'programcode', 'semester', 'category', 'quota', 'regulation', 'gender', 'section', 'admissionyear', 'student', 'regno'];
const FILTERS = [...STUDENT_FILTERS, 'feegroup', 'feeitem'];
const IN = 'In ledger', OUT = 'Not in ledger';
const BUCKETS = ['Not yet due', '1-30 days', '31-60 days', '61-90 days', 'Over 90 days', 'No due date'];
const bucket = (day, days) => (!day ? BUCKETS[5] : days <= 0 ? BUCKETS[0] : days <= 30 ? BUCKETS[1] : days <= 60 ? BUCKETS[2] : days <= 90 ? BUCKETS[3] : BUCKETS[4]);
const indiaDay = d => (d && Number.isFinite(+new Date(d)) ? new Date(+new Date(d) + 330 * 60000).toISOString().slice(0, 10) : '');
const lateDays = (day, today) => (day ? Math.round((new Date(today) - new Date(day)) / DAY) : 0);
const yearOf = s => text(s.academicyear) || text(s.admissionyear);
const active = s => Number(s.status) !== 0 && !/cancel/i.test(text(s.status1));
const itemKey = (year, semester, group, item) => [year, semester, group, item].map(low).join('|');

// The semester before, when both fall in one academic year (2 -> 1, 4 -> 3).
function semestersOf(semester, previous) {
  const s = text(semester), m = /^(.*?)(\d+)$/.exec(s), n = m ? Number(m[2]) : 0;
  return previous && n && n % 2 === 0 ? [s, `${m[1]}${n - 1}`] : [s];
}
// Fee rows that apply to one student. A row for a category, quota, gender... the student has no value for is used only when
// every such row for that item has the same amount; otherwise it is reported in `unclear`, never guessed.
function feesFor(student, rows) {
  const facts = f => [[f.feecategory, studentCategory(student), 'category'], [f.quota, student.quota, 'quota'], [f.gender, student.gender, 'gender'], [f.regulation, student.regulation, 'regulation'], [f.major, student.Major, 'major'], [f.minor, student.Minor || student.minorsub, 'minor']];
  const wild = v => !text(v) || /^(all|any|na|both)$/i.test(text(v)), groups = new Map();
  for (const fee of rows) {
    if (!feeFits(fee, student) || !matches(fee.major, student.Major) || !matches(fee.minor, student.Minor || student.minorsub)) continue;
    const special = facts(fee).filter(([v]) => !wild(v)), missing = special.filter(([, v]) => !text(v)).map(x => x[2]);
    const k = itemKey('', fee.semester, fee.feegroup, fee.feeeitem); if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push({ fee, special: special.length, missing });
  }
  const fees = [], unclear = [];
  for (const list of groups.values()) {
    const sure = list.filter(x => !x.missing.length);
    if (sure.length) { const most = Math.max(...sure.map(x => x.special)); fees.push(...sure.filter(x => x.special === most).map(x => x.fee)); }
    else if (new Set(list.map(x => money(x.fee.amount))).size === 1) fees.push(list[0].fee);
    else unclear.push({ feeitem: text(list[0].fee.feeeitem), missing: [...new Set(list.flatMap(x => x.missing))] });
  }
  return { fees, unclear };
}
// Pending items of one student. ledger: all their entries. setups: Map of year|program|semester -> last date to pay.
function pendingFor(student, ledger, feeRows, { today, setups = new Map(), semesters = [] }) {
  const live = ledger.filter(r => r.feetransferretired !== true), items = [], notes = { nodate: 0, unclear: [] };
  for (const r of live) {
    const balance = money(r.balance); if (!(balance > 0)) continue;
    const due = indiaDay(r.duedate); if (!due) { notes.nodate++; continue; }
    if (due >= today) continue;
    items.push({ source: IN, academicyear: text(r.academicyear), semester: text(r.semester), feegroup: text(r.feegroup) || NONE, feeitem: text(r.feeitem) || NONE, amount: money(r.amount), paid: money(r.paid), concession: money(r.concession), pending: balance, duedate: due, days: lateDays(due, today) });
  }
  if (semesters.length && active(student)) {
    const ids = new Set(live.map(r => text(r.feeid)).filter(Boolean)), keys = new Set(live.map(r => itemKey(r.academicyear, r.semester, r.feegroup, r.feeitem)));
    const { fees, unclear } = feesFor(student, feeRows); notes.unclear = unclear;
    for (const f of fees) {
      if (ids.has(String(f._id)) || keys.has(itemKey(f.academicyear, f.semester, f.feegroup, f.feeeitem))) continue;
      const setup = setups.get([f.academicyear, f.programcode, f.semester].map(low).join('|')), due = setup ? new Date(setup).toISOString().slice(0, 10) : indiaDay(f.classdate);
      items.push({ source: OUT, academicyear: text(f.academicyear), semester: text(f.semester), feegroup: text(f.feegroup) || NONE, feeitem: text(f.feeeitem) || NONE, amount: money(f.amount), paid: 0, concession: 0, pending: money(f.amount), duedate: due, days: Math.max(0, lateDays(due, today)) });
    }
  }
  return { items, notes };
}

function cleanBody(body = {}) {
  R.filterQuery(body.filters, FILTERS); // refuses unknown fields and values
  const one = (v, list, name) => { if (v === undefined || v === '') return list[0]; if (!list.includes(v)) throw fail(`Choose a valid ${name}`); return v; };
  const picked = Object.fromEntries(Object.entries(body.filters || {}).map(([f, v]) => [f, new Set(v.map(text).filter(Boolean))]).filter(([, v]) => v.size));
  return { picked, source: one(body.source, ['All', IN, OUT], 'source'), when: one(body.when, ['All', 'Past due'], 'due option'), previous: body.previous === true };
}
const passes = (set, v) => !set || set.has(text(v)) || (!text(v) && set.has(NONE));

async function report(colid, body, now = Date.now()) {
  const { picked, source, when, previous } = cleanBody(body), today = R.indiaToday(now);
  const names = await R.programNames(colid), start = R.indiaStart(today);
  const q = { colid, role: /^student$/i };
  for (const f of ['programcode', 'semester', 'regno']) if (picked[f] && !picked[f].has(NONE)) q[f] = { $in: [...picked[f]] };
  const view = s => ({ academicyear: yearOf(s), programcode: s.programcode, semester: s.semester, category: studentCategory(s), quota: s.quota, regulation: s.regulation, gender: s.gender, section: s.section, admissionyear: s.admissionyear, student: s.name, regno: s.regno });
  const wanted = s => { const v = view(s); return STUDENT_FILTERS.every(f => passes(picked[f], v[f])); };
  const found = (await User.find(q).select('name email phone regno rollno academicyear admissionyear program programcode semester section category feecategory quota gender regulation Major Minor minorsub status status1').lean()).filter(wanted);
  const checks = { noregno: 0, sameregno: 0, nodate: 0, nostructure: new Map(), unclear: [], unclearcount: 0 }, people = new Map();
  for (const s of found) { const r = text(s.regno); if (!r || /^n\/?a$/i.test(r)) checks.noregno++; else if (people.has(r)) checks.sameregno++; else people.set(r, s); }

  // Overdue entries of students who no longer have a user record.
  const [owing, known] = await Promise.all([Ledger.distinct('regno', { colid, balance: { $gt: 0 }, duedate: { $lt: start }, feetransferretired: { $ne: true } }), User.distinct('regno', { colid, role: /^student$/i })]);
  const users = new Set(known.map(text)), lost = owing.filter(r => text(r) && !users.has(text(r)) && passes(picked.regno, r));
  const ledger = new Map(), select = 'regno student programcode semester academicyear admissionyear regulation feecategory feegroup feeitem amount paid concession balance duedate feeid feetransferretired';
  const regnos = [...people.keys(), ...lost], add = rows => { for (const r of rows) { const k = text(r.regno); if (!ledger.has(k)) ledger.set(k, []); ledger.get(k).push(r); } };
  if (regnos.length > 5000) { const want = new Set(regnos.map(text)); add((await Ledger.find({ colid }).select(select).lean()).filter(r => want.has(text(r.regno)))); }
  else for (let i = 0; i < regnos.length; i += 1000) add(await Ledger.find({ colid, regno: { $in: regnos.slice(i, i + 1000) } }).select(select).lean());
  for (const r of lost) { const last = [...(ledger.get(text(r)) || [])].sort((a, b) => text(b.academicyear).localeCompare(text(a.academicyear)))[0]; if (!last) continue; const s = { regno: text(r), name: last.student, academicyear: last.academicyear, admissionyear: last.admissionyear, programcode: last.programcode, semester: last.semester, regulation: last.regulation, feecategory: last.feecategory, gone: true, status: 0 }; if (wanted(s)) people.set(s.regno, s); }

  const list = [...people.values()], alive = list.filter(s => !s.gone && active(s)), years = [...new Set(alive.map(yearOf).filter(Boolean))];
  const [fees, dates] = await Promise.all([Fees.find({ colid, academicyear: { $in: years } }).select('academicyear programcode semester feecategory quota gender regulation major minor feegroup feeeitem amount classdate status').lean(), DateSetup.find({ colid, academicyear: { $in: years } }).select('academicyear programcode semester enddate').lean()]);
  const byScope = new Map(); for (const f of fees) { const k = [f.academicyear, f.programcode, f.semester].map(low).join('|'); if (!byScope.has(k)) byScope.set(k, []); byScope.get(k).push(f); }
  const setups = new Map(dates.map(d => [[d.academicyear, d.programcode, d.semester].map(low).join('|'), d.enddate]));

  const students = [], items = [];
  const T = () => ({ count: 0, students: 0, inledger: 0, notinledger: 0, pending: 0 }), totals = { ...T(), overdue: 0, checked: list.length }, G = { programcode: new Map(), feeitem: new Map(), feegroup: new Map(), semester: new Map(), category: new Map(), academicyear: new Map() }, ages = new Map(BUCKETS.map(b => [b, { ...T(), key: b, label: b }]));
  const bump = (t, it) => { t.count++; t.pending = money(t.pending + it.pending); const f = it.source === IN ? 'inledger' : 'notinledger'; t[f] = money(t[f] + it.pending); };
  for (const s of list) {
    const semesters = s.gone ? [] : semestersOf(s.semester, previous), rows = semesters.flatMap(x => byScope.get([yearOf(s), s.programcode, x].map(low).join('|')) || []);
    const { items: all, notes } = pendingFor(s, ledger.get(text(s.regno)) || [], rows, { today, setups, semesters });
    const program = names.get(text(s.programcode))?.program || text(s.program) || text(s.programcode) || NONE;
    checks.nodate += notes.nodate;
    if (!s.gone && active(s) && !rows.length) { const k = `${yearOf(s) || 'No year'} · ${program} · semester ${text(s.semester) || 'not set'}`; checks.nostructure.set(k, (checks.nostructure.get(k) || 0) + 1); }
    if (notes.unclear.length) { checks.unclearcount++; if (checks.unclear.length < 300) checks.unclear.push({ regno: s.regno, student: s.name, missing: [...new Set(notes.unclear.flatMap(u => u.missing))].join(', '), items: notes.unclear.map(u => u.feeitem).join(', ') }); }
    const mine = all.filter(i => (source === 'All' || i.source === source) && (when === 'All' || i.source === IN || i.days > 0) && passes(picked.feegroup, i.feegroup) && passes(picked.feeitem, i.feeitem));
    if (!mine.length) continue;
    const base = { regno: text(s.regno), student: text(s.name) || NONE, rollno: text(s.rollno), program, programcode: text(s.programcode), studentsemester: text(s.semester), section: text(s.section), category: studentCategory(s) || NONE, quota: text(s.quota) };
    const row = { _id: base.regno, ...base, studentyear: yearOf(s), phone: text(s.phone), email: text(s.email), former: !!s.gone || !active(s), count: 0, inledger: 0, notinledger: 0, pending: 0, days: 0, duedate: '' }, seen = new Set();
    for (const it of mine) {
      bump(row, it); bump(totals, it); if (it.days > 0) totals.overdue = money(totals.overdue + it.pending);
      row.days = Math.max(row.days, it.days); if (it.duedate && (!row.duedate || it.duedate < row.duedate)) row.duedate = it.duedate;
      const keys = { programcode: base.programcode || NONE, feeitem: it.feeitem, feegroup: it.feegroup, semester: it.semester || NONE, category: base.category, academicyear: it.academicyear || NONE }, late = bucket(it.duedate, it.days);
      const into = (map, k, id, label) => { if (!map.has(k)) map.set(k, { ...T(), key: k, label }); const t = map.get(k); bump(t, it); if (!seen.has(id)) { seen.add(id); t.students++; } };
      for (const [f, k] of Object.entries(keys)) into(G[f], k, `${f}|${k}`, f === 'programcode' ? (program === k ? k : `${program} (${k})`) : k);
      into(ages, late, `age|${late}`, late);
      items.push({ _id: `${base.regno}-${items.length}`, ...base, ...it });
    }
    totals.students++; students.push(row);
  }
  students.sort((a, b) => b.pending - a.pending || a.regno.localeCompare(b.regno));
  const rank = new Map(students.map((s, i) => [s.regno, i])); items.sort((a, b) => rank.get(a.regno) - rank.get(b.regno));
  const sorted = (f, m) => [...m.values()].sort((a, b) => (['semester', 'academicyear'].includes(f) ? a.key.localeCompare(b.key, 'en', { numeric: true }) : b.pending - a.pending));
  return { today, totals, students: students.slice(0, STUDENTS), items: items.slice(0, ITEMS), truncated: students.length > STUDENTS || items.length > ITEMS, limits: { students: STUDENTS, items: ITEMS },
    groups: Object.fromEntries(Object.entries(G).map(([f, m]) => [f, sorted(f, m)])), ageing: [...ages.values()].filter(a => a.count),
    checks: { ...checks, nostructure: [...checks.nostructure].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count).slice(0, 100) } };
}

async function options(colid) {
  const q = { colid, role: /^student$/i }, uniq = v => [...new Set(v.map(text).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const d = f => User.distinct(f, q), [years, adm, code, sem, cat, feecat, quota, reg, gender, section, g1, g2, i1, i2, names] = await Promise.all([d('academicyear'), d('admissionyear'), d('programcode'), d('semester'), d('category'), d('feecategory'), d('quota'), d('regulation'), d('gender'), d('section'),
    Fees.distinct('feegroup', { colid }), Ledger.distinct('feegroup', { colid }), Fees.distinct('feeeitem', { colid }), Ledger.distinct('feeitem', { colid }), R.programNames(colid)]);
  return { options: { academicyear: uniq([...years, ...adm]).reverse(), admissionyear: uniq(adm).reverse(), programcode: uniq(code), semester: uniq(sem), category: uniq([...cat, ...feecat]), quota: uniq(quota), regulation: uniq(reg), gender: uniq(gender), section: uniq(section), feegroup: uniq([...g1, ...g2]), feeitem: uniq([...i1, ...i2]) },
    programs: Object.fromEntries([...names].map(([c, p]) => [c, p.program || c])), searched: ['student', 'regno'] };
}
async function values(colid, field, search) {
  if (!['student', 'regno'].includes(field)) throw fail('That field cannot be searched');
  const s = text(search).slice(0, 80); if (s.length < 2) return [];
  const rx = { $regex: s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' }, name = field === 'student' ? 'name' : 'regno';
  const [a, b] = await Promise.all([User.find({ colid, role: /^student$/i, [name]: rx }).select(name).limit(50).lean(), Ledger.aggregate([{ $match: { colid, [field]: rx } }, { $group: { _id: `$${field}` } }, { $limit: 50 }])]);
  return [...new Set([...a.map(u => text(u[name])), ...b.map(r => text(r._id))])].filter(Boolean).sort().slice(0, 50);
}
module.exports = { FILTERS, IN, OUT, semestersOf, feesFor, pendingFor, cleanBody, report, options, values };

// Fees reports (Fees dashboard admin): report definitions, filters, calculations and ledger entry validation.
// Every total and group is calculated in the database over all matching entries; only the row list is limited.
const Ledger = require('../Models/ledgerstud');
const Fees = require('../Models/fees');
const Program = require('../Models/mprograms');
const User = require('../Models/user');

const fail = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, extra });
const text = v => String(v ?? '').trim();
const money = v => Math.round((Number(v) || 0) * 100) / 100;
const escape = v => text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const NONE = 'Not specified', DAY = 86400000, ROWS = 15000;

const LEDGER_FILTERS = ['academicyear', 'admissionyear', 'institution', 'programcode', 'regulation', 'major', 'minor', 'semester', 'student', 'regno', 'user', 'name',
  'feegroup', 'feecategory', 'feeitem', 'feetype', 'feebook', 'cashbook', 'refundable', 'status', 'paymode', 'type', 'installment'];
const SEARCHED = ['student', 'regno', 'user', 'name']; // too many values for a list: looked up while typing
const PIVOT_FIELDS = LEDGER_FILTERS.filter(f => !['user', 'name', 'institution'].includes(f));
const FEE_FILTERS = ['academicyear', 'program', 'programcode', 'semester', 'feecategory', 'feegroup', 'feeeitem', 'feebook', 'cashbook', 'regulation', 'major', 'minor', 'refundable'];
const PARTIAL = require('./partialFeePaid').scope;

// date: field the date range applies to. dated: only entries that have that date.
const REPORTS = {
  pivot: { source: 'ledger', date: 'paiddate', dated: true },
  analytics: { source: 'ledger', groups: ['feegroup', 'feeitem', 'programcode', 'academicyear', 'semester'], sort: { academicyear: -1, programcode: 1, feegroup: 1 } },
  paidanalytics: { source: 'ledger', date: 'paiddate', dated: true, daily: true, groups: ['feegroup', 'feeitem', 'programcode', 'academicyear', 'paymode'], sort: { paiddate: -1 } },
  paid: { source: 'ledger', date: 'paiddate', dated: true, payments: true, daily: true, groups: ['programcode', 'feegroup', 'feecategory', 'paymode', 'feeitem'], sort: { paiddate: -1, _id: 1 } },
  partial: { source: 'ledger', date: 'paiddate', scope: PARTIAL, payments: true, groups: ['programcode', 'feegroup', 'feecategory', 'feeitem', 'semester'], sort: { balance: -1 } },
  programwise: { source: 'ledger', date: 'paiddate', access: true, groups: ['programcode', 'feegroup', 'feecategory', 'feeitem', 'semester'], sort: { programcode: 1, student: 1 } },
  pending: { source: 'ledger', overdue: true, rollno: true, required: ['academicyear', 'programcode', 'semester', 'feeitem'], groups: ['feegroup', 'feecategory', 'status'], sort: { duedate: 1, regno: 1 } },
  feesmodel: { source: 'fees', groups: ['feegroup', 'programcode', 'semester', 'feecategory', 'feebook'], sort: { academicyear: -1, programcode: 1, feegroup: 1 } },
  feeitem: { source: 'fees', groups: ['semester', 'feeeitem', 'feegroup', 'programcode'], sort: { semester: 1, feegroup: 1, feeeitem: 1 } }
};
const LABELS = { academicyear: 'Academic year', programcode: 'Program', semester: 'Semester', feeitem: 'Fee item' };

/* ---------- filters and dates ---------- */
const indiaToday = (now = Date.now()) => new Date(now + 330 * 60000).toISOString().slice(0, 10);
const indiaStart = day => new Date(`${day}T00:00:00+05:30`);
const validDay = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(+new Date(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
function range(body, needed = false) {
  const from = text(body.from), to = text(body.to);
  if (from && !validDay(from)) throw fail('Enter a valid from date');
  if (to && !validDay(to)) throw fail('Enter a valid to date');
  if (from && to && from > to) throw fail('The from date is after the to date');
  if (needed && (!from || !to)) throw fail('Choose the from and to dates');
  const q = {};
  if (from) q.$gte = indiaStart(from);
  if (to) q.$lt = new Date(+indiaStart(to) + DAY);
  return Object.keys(q).length ? q : null;
}
function filterQuery(filters, allowed) {
  const q = {};
  if (filters === undefined || filters === null) return q;
  if (typeof filters !== 'object' || Array.isArray(filters)) throw fail('Filters are not valid');
  for (const [field, raw] of Object.entries(filters)) {
    if (!allowed.includes(field)) throw fail('A filter field is not valid');
    if (!Array.isArray(raw) || raw.length > 200 || raw.some(v => !['string', 'number'].includes(typeof v))) throw fail('Filter values are not valid');
    const values = [...new Set(raw.map(text).filter(Boolean))];
    if (!values.length) continue;
    q[field] = values.includes(NONE) ? { $in: [...values.filter(v => v !== NONE), '', null] } : { $in: values };
  }
  return q;
}
function buildMatch(kind, colid, body = {}, accessCodes = null) {
  const d = REPORTS[kind];
  if (!d) throw fail('Unknown report', 404);
  const fields = d.source === 'fees' ? FEE_FILTERS : LEDGER_FILTERS;
  const q = { ...filterQuery(body.filters, fields), ...(d.scope || {}), colid };
  const missing = (d.required || []).filter(f => !q[f]);
  if (missing.length) throw fail(`Choose ${missing.map(f => LABELS[f].toLowerCase()).join(', ')} first`);
  if (d.date) {
    const r = range(body);
    if (r) q[d.date] = r; else if (d.dated) q[d.date] = { $ne: null };
  }
  if (d.overdue) { q.balance = { $gt: 0 }; q.duedate = { $lt: indiaStart(indiaToday()) }; }
  if (accessCodes) q.$and = [{ programcode: { $in: accessCodes } }];
  return q;
}

/* ---------- calculations ---------- */
const num = f => ({ $convert: { input: `$${f}`, to: 'double', onError: 0, onNull: 0 } });
const SUMS = { count: { $sum: 1 }, amount: { $sum: num('amount') }, paid: { $sum: num('paid') }, concession: { $sum: num('concession') }, balance: { $sum: num('balance') } };
const named = f => ({ $cond: [{ $in: [{ $ifNull: [`$${f}`, ''] }, ['', null]] }, NONE, `$${f}`] });
const clean = r => ({ count: r?.count || 0, amount: money(r?.amount), paid: money(r?.paid), concession: money(r?.concession), balance: money(r?.balance) });

async function programNames(colid) {
  const rows = await Program.find({ colid }).select('program programcode department level year').sort({ year: -1 }).lean(), map = new Map();
  for (const p of rows) { const c = text(p.programcode); if (c && !map.has(c)) map.set(c, p); }
  return map;
}
const programLabel = (code, names) => { const p = names.get(text(code))?.program; return p && text(p) !== text(code) ? `${p} (${code})` : code; };

async function grouped(model, match, field, names) {
  const rows = await model.aggregate([{ $match: match }, { $group: { _id: named(field), ...SUMS } }, { $sort: { amount: -1, _id: 1 } }, { $limit: 1000 }]);
  const list = rows.map(r => ({ key: String(r._id), label: field === 'programcode' ? programLabel(String(r._id), names) : String(r._id), ...clean(r) }));
  return ['semester', 'academicyear'].includes(field) ? list.sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true })) : list;
}
async function totalsOf(model, match, students = true) {
  const [r] = await model.aggregate([{ $match: match }, { $group: { _id: null, ...SUMS } }]);
  const people = students ? (await model.aggregate([{ $match: match }, { $group: { _id: '$regno' } }, { $count: 'n' }]))[0]?.n || 0 : undefined;
  return { ...clean(r), ...(students ? { students: people } : {}) };
}

async function pivot(colid, body) {
  const fields = Array.isArray(body.fields) ? [...new Set(body.fields)] : [];
  if (!fields.length) throw fail('Choose at least one field to group by');
  if (fields.length > 6) throw fail('Choose up to 6 fields to group by');
  if (fields.some(f => !PIVOT_FIELDS.includes(f))) throw fail('A pivot field is not valid');
  const match = buildMatch('pivot', colid, body);
  const [rows, totals, names] = await Promise.all([
    Ledger.aggregate([{ $match: match }, { $group: { _id: Object.fromEntries(fields.map(f => [f, named(f)])), ...SUMS } }, { $sort: { paid: -1, amount: -1 } }, { $limit: ROWS + 1 }]),
    totalsOf(Ledger, match), programNames(colid)
  ]);
  return { fields, totals, truncated: rows.length > ROWS, limit: ROWS,
    rows: rows.slice(0, ROWS).map((r, i) => {
      const p = fields.includes('programcode') ? names.get(text(r._id.programcode)) : null;
      return { _id: String(i + 1), ...r._id, ...(fields.includes('programcode') ? { programname: p?.program || '', level: p?.level || '' } : {}), ...clean(r),
        label: fields.map(f => (f === 'programcode' ? programLabel(r._id[f], names) : r._id[f])).join(' · ') };
    }) };
}

// Department and program access come from Programwise access, as in Programwise fees report.
async function access(colid, actor) {
  const mine = await require('../Models/programwiseaccessds').find({ colid, useremail: text(actor.email) }).select('programcode department').lean();
  const names = await programNames(colid), full = /^(all|sysadmin)$/i.test(actor.role);
  const own = new Map(mine.filter(r => text(r.programcode)).map(r => [text(r.programcode), text(r.department)]));
  const all = !own.size && full;
  const codes = all ? [...names.keys()] : [...own.keys()];
  return { all, codes, departments: Object.fromEntries(codes.map(c => [c, own.get(c) || text(names.get(c)?.department) || NONE])) };
}

async function addPayments(colid, rows) {
  const found = new Map(), ids = rows.map(r => String(r._id));
  for (let i = 0; i < ids.length; i += 1000) {
    const list = await require('../Models/studentonlinepaymentds').find({ colid, 'ledgeritems.ledgerid': { $in: ids.slice(i, i + 1000) } })
      .select('refno gatewayrefno gateway gatewaytype paymentstatus description ledgeritems.ledgerid').lean();
    for (const p of list) for (const it of p.ledgeritems || []) if (it.ledgerid) found.set(String(it.ledgerid), p);
  }
  return rows.map(r => { const p = found.get(String(r._id)) || {}; return { ...r, paymentreference: r.paydetails || p.gatewayrefno || p.refno || '', onlinepaymentrefno: p.refno || '', gatewayrefno: p.gatewayrefno || '', gateway: p.gateway || '', gatewaytype: p.gatewaytype || '', paymentstatus: p.paymentstatus || r.status || '', transactiondescription: p.description || r.comments || '' }; });
}
const ROW_FIELDS = `${LEDGER_FILTERS.join(' ')} program amount paid concession balance Latefinedue Latefinepaid duedate paiddate classdate paydetails feeid comments`;

async function run(kind, colid, body = {}, actor = {}) {
  if (kind === 'pivot') return pivot(colid, body);
  const d = REPORTS[kind];
  if (!d) throw fail('Unknown report', 404);
  let allowed = null, codes = null;
  if (d.access) {
    allowed = await access(colid, actor);
    const want = Array.isArray(body.departments) ? body.departments.map(text).filter(Boolean) : [];
    codes = allowed.codes.filter(c => !want.length || want.includes(allowed.departments[c]));
  }
  const model = d.source === 'fees' ? Fees : Ledger, match = buildMatch(kind, colid, body, codes), names = await programNames(colid);
  const [totals, found, daily, ...groups] = await Promise.all([
    totalsOf(model, match, d.source === 'ledger'),
    model.find(match).select(d.source === 'fees' ? `${FEE_FILTERS.join(' ')} category quota gender amount status feestructure classdate` : ROW_FIELDS).sort(d.sort).limit(ROWS + 1).lean(),
    d.daily ? model.aggregate([{ $match: match }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$paiddate', timezone: 'Asia/Kolkata' } }, ...SUMS } }, { $sort: { _id: 1 } }]) : [],
    ...d.groups.map(f => grouped(model, match, f, names))
  ]);
  let rows = found.slice(0, ROWS).map(r => ({ ...r, program: text(r.program) || names.get(text(r.programcode))?.program || r.programcode || NONE,
    ...(allowed ? { department: allowed.departments[text(r.programcode)] || NONE } : {}) }));
  if (d.payments) rows = await addPayments(colid, rows);
  if (d.rollno) {
    const users = await User.find({ colid, role: /^student$/i, regno: { $in: [...new Set(rows.map(r => r.regno).filter(Boolean))] } }).select('regno rollno').lean();
    const roll = new Map(users.map(u => [text(u.regno), u.rollno]));
    rows = rows.map(r => ({ ...r, rollno: roll.get(text(r.regno)) || '' }));
  }
  const out = { totals, rows, truncated: found.length > ROWS, limit: ROWS, groups: Object.fromEntries(d.groups.map((f, i) => [f, groups[i]])) };
  if (d.daily) out.daily = daily.map(r => ({ day: r._id, ...clean(r) }));
  if (allowed) {
    const dep = new Map();
    for (const g of out.groups.programcode) { const k = allowed.departments[g.key] || NONE, t = dep.get(k) || { key: k, label: k, programs: 0, count: 0, amount: 0, paid: 0, concession: 0, balance: 0 }; t.programs++; for (const f of ['count', 'amount', 'paid', 'concession', 'balance']) t[f] = money(t[f] + g[f]); dep.set(k, t); g.department = k; }
    out.groups = { department: [...dep.values()].sort((a, b) => b.amount - a.amount), ...out.groups };
    out.access = { all: allowed.all, programs: allowed.codes.length };
  }
  return out;
}

async function options(source, colid) {
  const model = source === 'fees' ? Fees : Ledger, fields = source === 'fees' ? FEE_FILTERS : LEDGER_FILTERS.filter(f => !SEARCHED.includes(f));
  const [names, ...lists] = await Promise.all([programNames(colid), ...fields.map(f => model.distinct(f, { colid }))]);
  return { options: Object.fromEntries(fields.map((f, i) => { const list = [...new Set(lists[i].map(text).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })); return [f, f === 'academicyear' ? list.reverse() : list]; })),
    programs: Object.fromEntries([...names].map(([c, p]) => [c, p.program || c])), searched: source === 'fees' ? [] : SEARCHED };
}
async function values(colid, field, search) {
  if (!SEARCHED.includes(field)) throw fail('That field cannot be searched');
  if (text(search).length < 2) return [];
  const rows = await Ledger.aggregate([{ $match: { colid, [field]: { $regex: escape(text(search).slice(0, 80)), $options: 'i' } } }, { $group: { _id: `$${field}` } }, { $sort: { _id: 1 } }, { $limit: 50 }]);
  return rows.map(r => String(r._id));
}

// Student cards for Student ledger CRUD and Student ledger adjustment.
async function students(colid, body = {}) {
  const match = { ...filterQuery(body.filters, LEDGER_FILTERS), colid }, q = text(body.search).slice(0, 80);
  if (q) match.$or = ['student', 'regno', 'user'].map(f => ({ [f]: { $regex: escape(q), $options: 'i' } }));
  if (body.due === true) match.balance = { $gt: 0 };
  const page = Math.max(0, Math.min(10000, parseInt(body.page, 10) || 0)), size = 24;
  const [rows, totals, names] = await Promise.all([
    Ledger.aggregate([{ $match: match }, { $sort: { _id: 1 } }, { $group: { _id: '$regno', student: { $last: '$student' }, programcode: { $last: '$programcode' }, semester: { $last: '$semester' }, ...SUMS } }, { $sort: { balance: -1, _id: 1 } }, { $skip: page * size }, { $limit: size }]),
    totalsOf(Ledger, match), programNames(colid)
  ]);
  return { students: rows.map(r => ({ regno: r._id || '', student: r.student || NONE, programcode: r.programcode || '', program: programLabel(r.programcode || '', names), semester: r.semester || '', ...clean(r) })), totals, page, size };
}

/* ---------- ledger entries ---------- */
const ENTRY = {
  text: ['academicyear', 'admissionyear', 'institution', 'program', 'programcode', 'regulation', 'major', 'minor', 'semester', 'student', 'regno', 'user', 'name', 'feegroup', 'feeitem', 'feecategory', 'feetype', 'feebook', 'cashbook',
    'refundable', 'refundmode', 'refundrefno', 'refundcomments', 'paymode', 'paydetails', 'feecounter', 'type', 'installment', 'status', 'comments', 'doclink', 'feeid'],
  number: ['amount', 'paid', 'concession', 'Latefinedue', 'Latefinepaid', 'refundamount', 'refundedamount', 'cash', 'upi', 'cheque', 'card', 'pg', 'neft'],
  date: ['classdate', 'duedate', 'paiddate', 'refunddate']
};
const NAMES = { academicyear: 'Academic year', student: 'Student name', regno: 'Reg no', feegroup: 'Fee group', feeitem: 'Fee item', amount: 'Amount', paid: 'Paid', concession: 'Concession', Latefinedue: 'Late fine due', Latefinepaid: 'Late fine paid', refundamount: 'Refund amount', refundedamount: 'Refunded amount', classdate: 'Entry date', duedate: 'Due date', paiddate: 'Paid date', refunddate: 'Refund date', doclink: 'Document link' };
const nameOf = f => NAMES[f] || f[0].toUpperCase() + f.slice(1);
const ALL_FIELDS = [...ENTRY.text, ...ENTRY.number, ...ENTRY.date];

function toDay(v, label) {
  if (v === '' || v === null || v === undefined) return null;
  let s = v;
  if (typeof v === 'number' && v > 20000 && v < 80000) s = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * DAY).toISOString().slice(0, 10);
  s = text(s);
  const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s);
  if (dmy) s = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) s = s.slice(0, 10);
  if (!validDay(s) || s < '1990-01-01' || s > '2100-12-31') throw fail(`${label}: enter a valid date (YYYY-MM-DD or DD/MM/YYYY)`, 400);
  return new Date(`${s}T00:00:00Z`);
}
// input: only the fields sent are changed. current: the saved entry when editing.
function cleanEntry(input, current = null) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('Entry is not valid');
  const errors = {}, set = {};
  for (const f of ENTRY.text) if (input[f] !== undefined) { const v = text(input[f]); if (v.length > (f === 'comments' || f === 'refundcomments' ? 2000 : 300)) errors[f] = `${nameOf(f)} is too long`; set[f] = v; }
  for (const f of ENTRY.number) if (input[f] !== undefined) {
    const v = input[f] === '' || input[f] === null ? 0 : Number(input[f]);
    if (!Number.isFinite(v)) errors[f] = `${nameOf(f)}: enter a number`;
    else if (v < 0 || v > 1e10) errors[f] = `${nameOf(f)} must be 0 or more`;
    else if (Math.abs(v * 100 - Math.round(v * 100)) > 1e-6) errors[f] = `${nameOf(f)} can have at most 2 decimals`;
    else set[f] = money(v);
  }
  for (const f of ENTRY.date) if (input[f] !== undefined) try { set[f] = toDay(input[f], nameOf(f)); } catch (e) { errors[f] = e.message; }
  const all = { ...(current || {}), ...set };
  for (const f of ['academicyear', 'student', 'regno', 'feegroup', 'feeitem']) if ((!current || set[f] !== undefined) && !text(all[f])) errors[f] = `Enter ${nameOf(f).toLowerCase()}`;
  if (set.academicyear && !/^\d{4}(-\d{2,4})?$/.test(set.academicyear)) errors.academicyear = 'Academic year must look like 2026-27';
  const changed = f => !current || (set[f] !== undefined && money(set[f]) !== money(current[f]));
  if (!current && !errors.amount && !(Number(all.amount) > 0)) errors.amount = 'Enter an amount above 0';
  if (['amount', 'paid', 'concession'].some(changed)) {
    if (!errors.amount && !errors.paid && !errors.concession) {
      const left = money(money(all.amount) - money(all.paid) - money(all.concession));
      if (left < 0) errors[set.concession !== undefined && !changed('paid') && !changed('amount') ? 'concession' : 'paid'] = 'Paid and concession together are more than the amount';
      else set.balance = left;
    }
  }
  if ((!current || changed('paid') || set.paiddate !== undefined) && Number(all.paid) > 0 && !all.paiddate && !errors.paiddate) errors.paiddate = 'Enter the paid date, because an amount is paid';
  if (set.paiddate && set.paiddate > new Date(Date.now() + DAY)) errors.paiddate = 'The paid date is in the future';
  if (Number(all.refundedamount) > Number(all.paid || 0) && set.refundedamount !== undefined && changed('refundedamount')) errors.refundedamount = 'Refunded amount is more than the amount paid';
  if (set.doclink && !/^https?:\/\//i.test(set.doclink)) errors.doclink = 'The document link must start with http:// or https://';
  if (set.refundable !== undefined && set.refundable && !/^(yes|no)$/i.test(set.refundable)) errors.refundable = 'Refundable must be Yes or No';
  if (!current) { if (!set.classdate && !errors.classdate) set.classdate = new Date(`${indiaToday()}T00:00:00Z`); if (!set.status) set.status = 'Active'; if (!set.refundable) set.refundable = 'No'; if (set.balance === undefined) set.balance = 0; }
  else { if (set.status === '') errors.status = 'Enter a status'; if (set.classdate === null) errors.classdate = 'Enter the entry date'; for (const f of ['name', 'user']) if (set[f] === '') errors[f] = `Enter ${f}`; }
  return { set, errors };
}
const sameKey = r => ['academicyear', 'regno', 'semester', 'feegroup', 'feeitem', 'feecategory', 'installment'].map(f => text(r[f]).toLowerCase()).join('|');

module.exports = { REPORTS, LEDGER_FILTERS, PIVOT_FIELDS, FEE_FILTERS, ENTRY, ALL_FIELDS, ROWS, fail, text, money, indiaToday, indiaStart, range, filterQuery, buildMatch, run, options, values, students, totalsOf, access, cleanEntry, sameKey, programNames, nameOf, toDay };

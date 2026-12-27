// One search engine for the miscellaneous, receipt, refund and PDC reports: any field, dates, amount, status, totals and charts.
const Receipt = require('../Models/counterfee2transactionds'), { Refund, Pdc, ProgramTransfer } = require('../Models/feesdeskds'), { range } = require('./feesReports');
const { Award } = require('../Models/feeawardds');
const text = v => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const PERSON = { student: ['student'], regno: ['regno'], phone: ['phone'], email: ['email'], academicyear: ['academicyear'], programcode: ['programcode'], program: ['program'], semester: ['semester'], regulation: ['regulation'] };
const RECEIPT = { ...PERSON, receipt: ['receiptno', 'transactionid'], feeitem: ['items.feeitem'], feecategory: ['items.feecategory'], feegroup: ['items.feegroup'], paymode: ['paymode'], reference: ['referenceNumber', 'chequenumber'], collectedbyname: ['collectedbyname'], remarks: ['remarks'] };
const live = { cancelled: { $ne: true } }, MISC = { $or: [{ misctype: { $in: ['Student', 'Non student'] } }, { transactionid: /^MISC-/ }] };
const CONF = {
  misc: { Model: Receipt, base: MISC, fields: { ...RECEIPT, misctype: ['misctype'] }, amount: 'totalpaid', dates: { paiddate: 'paiddate' }, statuses: { Active: live, Cancelled: { cancelled: true } }, count: live, groups: ['items.feeitem', 'paymode', 'misctype', 'programcode'], itemamount: 'items.paidamount' },
  receipts: { Model: Receipt, base: {}, fields: RECEIPT, amount: 'totalpaid', dates: { paiddate: 'paiddate', cancelledat: 'cancelledat' }, statuses: { Active: live, Cancelled: { cancelled: true } }, count: live, groups: ['paymode'], itemamount: 'items.paidamount' },
  refunds: { Model: Refund, base: {}, fields: { ...PERSON, refundno: ['refundno'], receipt: ['receiptno'], feeitem: ['items.feeitem'], feecategory: ['items.feecategory'], feegroup: ['items.feegroup'], paymode: ['paymode'], reference: ['reference', 'chequenumber'], createdbyname: ['createdbyname'], reason: ['reason'] }, amount: 'amount', dates: { requestdate: 'requestdate', refunddate: 'refunddate' },
    statuses: { Waiting: { state: { $in: ['Submitted', 'In Review'] } }, Approved: { state: 'Approved' }, Paid: { state: 'Paid' }, Rejected: { state: 'Rejected' }, Withdrawn: { state: 'Withdrawn' } }, count: { state: { $nin: ['Rejected', 'Withdrawn'] } }, groups: ['items.feeitem', 'programcode', 'state', 'paymode'], itemamount: 'items.amount' },
  transfers: { Model: ProgramTransfer, base: {}, fields: { ...PERSON, transferno: ['transferno'], creditno: ['creditno'], toprogram: ['toprogram'], toprogramcode: ['toprogramcode'], tosemester: ['tosemester'], toacademicyear: ['toacademicyear'], feeitem: ['items.feeitem'], createdbyname: ['createdbyname'], reason: ['reason'] }, amount: 'carried', dates: { transferdate: 'transferdate' },
    statuses: { 'Carried forward': { carried: { $gt: 0 } }, 'Nothing carried': { carried: { $lte: 0 } } }, count: {}, groups: ['toprogramcode', 'programcode', 'toacademicyear', 'createdbyname'], itemamount: 'items.carried', sums: ['available', 'administrative', 'waived', 'newtotal'] },
  scholarships: { Model: Award, base: { kind: 'Scholarship' }, fields: { ...PERSON, awardno: ['awardno'], rulename: ['rulename'], category: ['category'], gender: ['gender'], quota: ['quota'], source: ['source'], createdbyname: ['createdbyname'], remarks: ['remarks'], creditno: ['creditno'] }, amount: 'amount', dates: { awarddate: 'awarddate', cancelledat: 'cancelledat' },
    statuses: { Active: { status: 'Active' }, Cancelled: { status: 'Cancelled' } }, count: { status: 'Active' }, groups: ['rulename', 'programcode', 'category', 'gender', 'academicyear'] },
  concessions: { Model: Award, base: { kind: 'Concession' }, fields: { ...PERSON, awardno: ['awardno'], rulename: ['rulename'], category: ['category'], gender: ['gender'], quota: ['quota'], source: ['source'], createdbyname: ['createdbyname'], remarks: ['remarks'], feeitem: ['feeitem'] }, amount: 'amount', dates: { awarddate: 'awarddate', cancelledat: 'cancelledat' },
    statuses: { Active: { status: 'Active' }, Cancelled: { status: 'Cancelled' } }, count: { status: 'Active' }, groups: ['feeitem', 'rulename', 'programcode', 'category', 'gender', 'academicyear'] },
  pdc: { Model: Pdc, base: {}, fields: { ...PERSON, receipt: ['receiptno', 'feereceiptno', 'transactionid'], chequenumber: ['chequenumber'], bankname: ['bankname'], accountholder: ['accountholder'], feeitem: ['items.feeitem'], feecategory: ['items.feecategory'], receivedbyname: ['receivedbyname'], remarks: ['remarks'] }, amount: 'amount', dates: { chequedate: 'chequedate', submitteddate: 'submitteddate', realiseddate: 'realiseddate' },
    statuses: { Pending: { status: 'Pending' }, Realised: { status: 'Realised' }, Bounced: { status: 'Bounced' }, Returned: { status: 'Returned' } }, count: {}, groups: ['status', 'bankname', 'items.feeitem', 'programcode'], itemamount: 'items.amount' }
};
const LIMIT = 2000, rx = (v, whole) => { const s = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); return new RegExp(whole ? `^\\s*${s}\\s*$` : s, 'i'); };
const conf = kind => { if (!Object.hasOwn(CONF, kind)) throw fail('Report not found', 404); return CONF[kind]; };
function match(colid, kind, b = {}) {
  const c = conf(kind), and = [c.base];
  if (['search', 'from', 'to'].some(k => typeof (b[k] ?? '') !== 'string')) throw fail('The search is not valid');
  const list = b.filters ?? [], num = (v, l) => { if (v === '' || v === undefined || v === null) return null; const n = Number(v); if (typeof v === 'object' || !Number.isFinite(n) || n < 0) throw fail(`${l} must be 0 or more`); return n; };
  if (!Array.isArray(list) || list.length > 15) throw fail('Use at most 15 filters');
  const quick = ['student', 'regno', 'phone', 'email', 'receipt', 'refundno', 'transferno', 'awardno', 'creditno', 'chequenumber', 'reference'].flatMap(f => c.fields[f] || []);
  for (const w of text(b.search).slice(0, 100).split(/\s+/).filter(Boolean).slice(0, 8)) and.push({ $or: quick.map(p => ({ [p]: rx(w) })) });
  for (const f of list) {
    if (!f || !Object.hasOwn(c.fields, f.field)) throw fail('Choose a valid search field');
    if (typeof f.value !== 'string' || !f.value.trim()) throw fail('Enter a value for every filter');
    if (!['contains', 'is'].includes(f.match ?? 'contains')) throw fail('Choose contains or is exactly');
    and.push({ $or: c.fields[f.field].map(p => ({ [p]: rx(f.value.trim().slice(0, 200), f.match === 'is') })) });
  }
  const min = num(b.min, 'Amount from'), max = num(b.max, 'Amount to'); if (min !== null && max !== null && min > max) throw fail('Amount from is more than amount to');
  if (min !== null || max !== null) and.push({ [c.amount]: { ...(min !== null ? { $gte: min } : {}), ...(max !== null ? { $lte: max } : {}) } });
  const status = b.status || 'All'; if (status !== 'All') { if (!Object.hasOwn(c.statuses, status)) throw fail('Choose a valid status'); and.push(c.statuses[status]); }
  const field = b.datefield || Object.keys(c.dates)[0]; if (!Object.hasOwn(c.dates, field)) throw fail('Choose a valid date');
  const dates = range({ from: b.from, to: b.to }); if (dates) and.push({ [field]: dates });
  return { colid, $and: and };
}
const r2 = v => Math.round((v || 0) * 100) / 100;
async function report(colid, kind, b = {}) {
  const c = conf(kind), m = match(colid, kind, b), counted = { $and: [m, c.count] }, field = b.datefield || Object.keys(c.dates)[0], amount = { $ifNull: [`$${c.amount}`, 0] };
  const group = g => c.Model.aggregate([{ $match: counted }, ...(g.startsWith('items.') ? [{ $unwind: '$items' }] : []), { $group: { _id: `$${g}`, count: { $sum: 1 }, amount: { $sum: g.startsWith('items.') ? { $ifNull: [`$${c.itemamount}`, 0] } : amount } } }, { $sort: { amount: -1 } }, { $limit: 30 }]);
  const [rows, [t], states, daily, ...groups] = await Promise.all([
    c.Model.find(m).select('-history -levels').sort({ [field]: kind === 'pdc' ? 1 : -1, createdAt: -1 }).limit(LIMIT).lean(),
    c.Model.aggregate([{ $match: m }, { $group: { _id: null, count: { $sum: 1 }, people: { $addToSet: '$regno' }, ...Object.fromEntries((c.sums || []).map(k => [k, { $sum: `$${k}` }])) } }, { $project: { count: 1, students: { $size: '$people' }, ...Object.fromEntries((c.sums || []).map(k => [k, 1])) } }]),
    Promise.all(Object.entries(c.statuses).map(async ([k, q]) => { const [x] = await c.Model.aggregate([{ $match: { $and: [m, q] } }, { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: amount } } }]); return [k, { count: x?.count || 0, amount: r2(x?.amount) }]; })),
    c.Model.aggregate([{ $match: { $and: [counted, { [field]: { $type: 'date' } }] } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: `$${field}`, timezone: '+05:30' } }, count: { $sum: 1 }, amount: { $sum: amount } } }, { $sort: { _id: 1 } }, { $limit: 4000 }]),
    ...c.groups.map(group)]);
  return { limit: LIMIT, truncated: (t?.count || 0) > LIMIT, totals: { count: t?.count || 0, students: t?.students || 0, ...Object.fromEntries((c.sums || []).map(k => [k, r2(t?.[k])])) }, states: Object.fromEntries(states), daily: daily.map(d => ({ day: d._id, count: d.count, amount: r2(d.amount) })),
    groups: Object.fromEntries(c.groups.map((g, i) => [g.replace('items.', ''), groups[i].map(x => ({ key: text(x._id) || 'Not specified', label: text(x._id) || 'Not specified', count: x.count, amount: r2(x.amount) }))])),
    rows: rows.map(r => ({ ...r, _id: String(r._id), feeitems: [...new Set((r.items || []).map(i => i.feeitem).filter(Boolean))].join(', '), number: r.receiptno || r.transactionid || r.transferno || r.awardno || '' })) };
}
async function values(colid, kind, field, term) {
  const c = conf(kind); if (!Object.hasOwn(c.fields, field)) throw fail('Choose a valid search field');
  const t = text(term).slice(0, 80), out = new Set();
  for (const p of c.fields[field]) for (const r of await c.Model.aggregate([{ $match: { colid, $and: [c.base] } }, ...(p.startsWith('items.') ? [{ $unwind: '$items' }] : []), { $group: { _id: `$${p}` } }, ...(t ? [{ $match: { _id: rx(t) } }] : []), { $sort: { _id: 1 } }, { $limit: 60 }])) if (text(r._id)) out.add(text(r._id));
  return [...out].slice(0, 60);
}
module.exports = { CONF, match, report, values, text, fail, r2 };

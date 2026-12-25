// Receipt search (Fees dashboard admin > Fees reports > Receipt search): counter fee receipts, cancelled ones included.
const Receipt = require('../Models/counterfee2transactionds');
const { fail, text, range, money } = require('./feesReports');
const FIELDS = { student: 'Student', regno: 'Reg no', transactionid: 'Receipt no', referenceNumber: 'Reference no', chequenumber: 'Cheque no', phone: 'Phone', email: 'Email', academicyear: 'Academic year', program: 'Program', programcode: 'Program code', semester: 'Semester', section: 'Section', admissionyear: 'Admission year', regulation: 'Regulation', feegroup: 'Fee group', feeitem: 'Fee item', paymode: 'Payment mode', collectedbyname: 'Collected by', remarks: 'Remarks' };
const QUICK = ['student', 'regno', 'receiptno', 'transactionid', 'referenceNumber', 'chequenumber', 'phone', 'email'], ROWS = 1000;
const path = f => (['feegroup', 'feeitem'].includes(f) ? `items.${f}` : f);
const rx = (v, whole) => { const s = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); return new RegExp(whole ? `^\\s*${s}\\s*$` : s, 'i'); };
function clean(body = {}) {
  if (typeof (body.search ?? '') !== 'string' || typeof (body.from ?? '') !== 'string' || typeof (body.to ?? '') !== 'string') throw fail('The search is not valid');
  const search = text(body.search).slice(0, 100), list = body.filters ?? [], num = (v, label) => { if (v === '' || v === undefined || v === null) return null; const n = Number(v); if (!Number.isFinite(n) || n < 0) throw fail(`${label} must be 0 or more`); return n; };
  if (!Array.isArray(list) || list.length > 15) throw fail('Use at most 15 filters');
  const filters = list.map(f => { if (!f || !Object.hasOwn(FIELDS, f.field)) throw fail('Choose a valid search field'); if (typeof f.value !== 'string' || !f.value.trim()) throw fail(`${FIELDS[f.field]}: enter a value`); if (!['contains', 'is'].includes(f.match ?? 'contains')) throw fail('Choose contains or is exactly'); return { field: f.field, match: f.match || 'contains', value: f.value.trim().slice(0, 150) }; });
  const min = num(body.min, 'Amount from'), max = num(body.max, 'Amount to'); if (min !== null && max !== null && min > max) throw fail('Amount from is more than amount to');
  const status = body.status || 'All'; if (!['All', 'Active', 'Cancelled'].includes(status)) throw fail('Choose a valid receipt status');
  return { search, filters, min, max, status, dates: range({ from: body.from, to: body.to }) };
}
function match(colid, q) {
  const and = [];
  // Every word must be found somewhere, so "asha 2026" works across fields.
  for (const word of q.search.split(/\s+/).filter(Boolean).slice(0, 8)) and.push({ $or: QUICK.map(f => ({ [f]: rx(word) })) });
  // The receipt number is the configured one, or the transaction ID on receipts made without a format.
  for (const f of q.filters) and.push(f.field === 'transactionid' ? { $or: ['receiptno', 'transactionid'].map(k => ({ [k]: rx(f.value, f.match === 'is') })) } : { [path(f.field)]: rx(f.value, f.match === 'is') });
  if (q.min !== null || q.max !== null) and.push({ totalpaid: { ...(q.min !== null ? { $gte: q.min } : {}), ...(q.max !== null ? { $lte: q.max } : {}) } });
  if (q.status !== 'All') and.push({ cancelled: q.status === 'Cancelled' ? true : { $ne: true } });
  if (q.dates && Object.keys(q.dates).length) and.push({ paiddate: q.dates });
  return { colid, ...(and.length ? { $and: and } : {}) };
}
async function search(colid, body) {
  const m = match(colid, clean(body)), live = { $ne: ['$cancelled', true] }, amount = { $ifNull: ['$totalpaid', 0] };
  // Credit adjustments are receipts, but not new money.
  const received = { $and: [live, { $ne: ['$paymode', 'Credit ledger'] }] };
  const [rows, [t], modes] = await Promise.all([
    Receipt.find(m).select('transactionid receiptno paiddate student regno phone email program programcode academicyear semester section paymode referenceNumber chequenumber totalpaid collectedbyname collectedby cancelled cancelreason items.feeitem items.feegroup createdAt').sort({ paiddate: -1, createdAt: -1 }).limit(ROWS).lean(),
    Receipt.aggregate([{ $match: m }, { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: { $cond: [received, amount, 0] } }, cancelled: { $sum: { $cond: [live, 0, 1] } }, cancelledamount: { $sum: { $cond: [live, 0, amount] } }, people: { $addToSet: '$regno' } } }, { $project: { count: 1, amount: 1, cancelled: 1, cancelledamount: 1, students: { $size: '$people' } } }]),
    Receipt.aggregate([{ $match: { ...m, cancelled: { $ne: true } } }, { $group: { _id: { $toUpper: { $ifNull: ['$paymode', ''] } }, count: { $sum: 1 }, amount: { $sum: amount } } }, { $sort: { amount: -1 } }])
  ]);
  return { limit: ROWS, truncated: (t?.count || 0) > ROWS, totals: { count: t?.count || 0, students: t?.students || 0, amount: money(t?.amount || 0), cancelled: t?.cancelled || 0, cancelledamount: money(t?.cancelledamount || 0) },
    modes: modes.map(x => ({ key: x._id || 'Not specified', label: x._id || 'Not specified', count: x.count, amount: money(x.amount) })),
    rows: rows.map(({ items = [], ...r }) => ({ ...r, _id: String(r._id), number: r.receiptno || r.transactionid, feeitem: [...new Set(items.map(i => i.feeitem).filter(Boolean))].join(', '), receiptstatus: r.cancelled ? 'Cancelled' : 'Active' })) };
}
async function values(colid, field, term) {
  if (!Object.hasOwn(FIELDS, field)) throw fail('Choose a valid search field');
  const p = path(field), t = text(term).slice(0, 80);
  if (field === 'transactionid') { const list = await Receipt.aggregate([{ $match: { colid } }, { $project: { no: { $ifNull: ['$receiptno', '$transactionid'] } } }, ...(t ? [{ $match: { no: rx(t) } }] : []), { $group: { _id: '$no' } }, { $sort: { _id: 1 } }, { $limit: 60 }]); return list.map(r => text(r._id)).filter(Boolean); }
  const rows = await Receipt.aggregate([{ $match: { colid, ...(t ? { [p]: rx(t) } : {}) } }, ...(p.includes('.') ? [{ $unwind: '$items' }, ...(t ? [{ $match: { [p]: rx(t) } }] : [])] : []), { $group: { _id: `$${p}` } }, { $sort: { _id: 1 } }, { $limit: 60 }]);
  return rows.map(r => text(r._id)).filter(Boolean);
}
module.exports = { FIELDS, clean, match, search, values };

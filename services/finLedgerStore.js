// Shared by the finance ledger pages and the Financial Accounting Dashboard.
const mongoose = require('mongoose');
const Record = require('../Models/finledgerds'), Audit = require('../Models/finledgerauditds');
const fail = (message, status = 400) => Object.assign(Error(message), { status });
const actorName = actor => actor.email || actor.name || String(actor._id);
async function nextNumber(colid, fy, type) {
  const counter = await Record.findOneAndUpdate({ colid, kind: 'counter', key: `${fy}|${type}`, void: false }, { $inc: { 'data.next': 1 }, $setOnInsert: { module: 'fa' } }, { upsert: true, new: true }).lean();
  return `${type.slice(0, 3).toUpperCase()}/${fy}/${String(counter.data.next).padStart(4, '0')}`;
}
async function tx(fn) {
  const session = await mongoose.startSession(); let out;
  try { await session.withTransaction(async () => { out = await fn(session); }); return out; }
  catch (e) { if (e.code === 20) throw fail('This needs a MongoDB replica set (transactions). Nothing was saved.', 503); throw e; } finally { await session.endSession(); }
}
const voucherKey = v => [v.financialyear, v.vouchertype, v.voucherno].map(x => String(x).toLowerCase()).join('|');
// The voucher must already be validated and numbered.
async function addVoucher(actor, voucher, session, reason = '') {
  const who = actorName(actor), colid = Number(actor.colid);
  const [row] = await Record.create([{ colid, module: 'fa', kind: 'voucher', key: voucherKey(voucher), data: voucher, createdBy: who, updatedBy: who }], { session });
  await Audit.create([{ colid, module: 'fa', kind: 'voucher', recordid: String(row._id), label: `${voucher.vouchertype} ${voucher.voucherno}`, action: 'Create', actor: who, reason, financialyear: voucher.financialyear, before: null, after: voucher, afteramount: voucher.amount }], { session });
  return row;
}
// Vouchers used elsewhere cannot be edited, deleted or (fee postings) reversed by hand.
async function protectVoucher(colid, row, reversing = false) {
  if (row.data.source === 'fees') throw fail('This voucher was made by fee posting. Correct the fee and post again, or undo the posting under Fees mapping and posting.', 409);
  if (row.data.source === 'payroll') throw fail('This voucher was made by Payroll processing in Payroll dashboard 2. Undo the payment there instead.', 409);
  if (!reversing && await Record.exists({ colid, kind: 'bankline', void: false, 'data.vouchers': String(row._id) })) throw fail('This voucher is matched to a bank statement line. Undo the match in Bank reconciliation first.', 409);
}
module.exports = { fail, actorName, nextNumber, tx, addVoucher, protectVoucher };

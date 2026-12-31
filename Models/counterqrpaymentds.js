// QR payments made at the counter (Fees dashboard admin > Fees from ledger). One row per QR code.
// Waiting -> Paid (gateway confirmed) -> Posted (ledger updated, receipt made). Review = paid, but the ledger could not take it.
const mongoose = require('mongoose');
const attempt = new mongoose.Schema({ gateway: String, ref: String, merchanttxnno: String, configid: String, sessionid: String, at: Date }, { _id: false });
const item = new mongoose.Schema({ ledgerid: { type: String, required: true }, feegroup: String, feeitem: String, academicyear: String, semester: String, amount: { type: Number, required: true } }, { _id: false });
const schema = new mongoose.Schema({
  colid: { type: Number, required: true }, token: { type: String, required: true, unique: true }, transactionid: { type: String, required: true, unique: true },
  studentid: String, student: String, regno: String, email: String, phone: String, program: String, programcode: String,
  items: { type: [item], required: true }, amount: { type: Number, required: true },
  // Credit = ad hoc money for the credit ledger (credit holds its fee details). creditamount = part of the fees paid from credit.
  kind: { type: String, enum: ['Fees', 'Credit'], default: 'Fees' }, credit: Object, creditamount: Number,
  gateway: { type: String, enum: ['cashfree', 'easebuzz', 'icici'], required: true }, origin: { type: String, required: true }, remarks: String,
  status: { type: String, enum: ['Waiting', 'Paid', 'Posted', 'Review', 'Expired', 'Cancelled', 'Closed'], default: 'Waiting' },
  attempts: { type: [attempt], default: [] }, starting: Date, checkedAt: Date, expiresAt: { type: Date, required: true },
  gatewayref: String, paidref: String, paidAt: Date, problem: String, note: String, history: { type: Array, default: [] },
  // Student = paid from the student's own login; they return to returnpath instead of the counter page.
  channel: { type: String, enum: ['Counter', 'Student'], default: 'Counter' }, returnpath: String,
  // accounts = also make the accounting entries (Advanced fee collection); accounting = what was posted.
  accounts: Boolean, accounting: Object,
  createdby: String, createdbyname: String
}, { timestamps: true });
schema.index({ colid: 1, createdAt: -1 });
schema.index({ colid: 1, regno: 1, status: 1 });
module.exports = mongoose.models.counterqrpaymentds || mongoose.model('counterqrpaymentds', schema);

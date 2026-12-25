// Payments collected from CRM 2 leads: recorded manually by staff, or paid online through a QR / link (Cashfree).
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true, index: true },
  leadid: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  lead: String, leademail: String, leadphone: String, academicyear: String,
  applicationid: { type: mongoose.Schema.Types.ObjectId },
  program: String, programcode: String,
  purpose: { type: String, required: true, trim: true },
  // 0 only when the credit ledger covers all of it.
  amount: { type: Number, required: true, min: 0 }, creditamount: Number, creditused: Number,
  mode: { type: String, enum: ['Manual', 'Online'], required: true },
  method: { type: String, trim: true },
  reference: { type: String, trim: true },
  notes: { type: String, trim: true },
  status: { type: String, enum: ['Pending', 'Paid', 'Failed', 'Cancelled', 'Expired'], default: 'Pending', index: true },
  receiptno: { type: String, trim: true },
  paiddate: Date,
  token: { type: String, unique: true, sparse: true },
  expiresAt: Date,
  orderid: String, orderids: { type: [String], default: undefined }, configid: mongoose.Schema.Types.ObjectId, environment: String,
  gatewayref: String,
  // Lead portal program fees: the fee configuration items this payment covers (posted to the Student ledger when paid).
  source: String,
  items: { type: [{ _id: false, feeid: String, semester: String, feegroup: String, feeitem: String, feetype: String, feecategory: String, amount: Number, originalamount: Number, adjustreason: String, duedate: Date }], default: undefined },
  ledgerposted: Date, ledgererror: String,
  createdby: String, updatedby: String
}, { timestamps: true });
schema.index({ colid: 1, leadid: 1, createdAt: -1 });
module.exports = mongoose.models.crm2leadpaymentds || mongoose.model('crm2leadpaymentds', schema);

// Payments collected from CRM 2 leads: recorded manually by staff, or paid online through a QR / link (Cashfree).
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true, index: true },
  leadid: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  regno: String, // filled when the lead is enrolled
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
  // Application / provisional admission / entrance test fee of a chosen program (services/leadFeePay). feefor = the application, or lead:<id>|year|code before it is
  // submitted. feekey is set while the fee is paid or its cheque is held, so a fee is taken once.
  feekind: { type: String, enum: ['Application', 'Provisional', 'Entrance'] }, feefor: String, feekey: String, bankname: String, chequedate: Date,
  items: { type: [{ _id: false, feeid: String, semester: String, feegroup: String, feeitem: String, feetype: String, feecategory: String, amount: Number, originalamount: Number, adjustreason: String, duedate: Date }], default: undefined },
  ledgerposted: Date, ledgererror: String,
  createdby: String, updatedby: String
}, { timestamps: true });
schema.index({ colid: 1, leadid: 1, createdAt: -1 });
schema.index({ colid: 1, feekey: 1 }, { unique: true, partialFilterExpression: { feekey: { $type: 'string' } }, name: 'one_payment_per_fee' });
schema.index({ colid: 1, feefor: 1, feekind: 1 }, { partialFilterExpression: { feefor: { $type: 'string' } } });
module.exports = mongoose.models.crm2leadpaymentds || mongoose.model('crm2leadpaymentds', schema);

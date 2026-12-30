// Credit ledger: money a student paid in advance or ad hoc, kept apart from the student ledger until it is used for a fee.
// amount = used + balance. holds = credit set aside for an online payment that is still open. rev changes on every update,
// so two payments can never use the same credit.
const mongoose = require('mongoose');
const hold = new mongoose.Schema({ ref: String, amount: Number, until: Date }, { _id: false });
const use = new mongoose.Schema({ ref: String, amount: Number, at: Date, by: String, byname: String, purpose: String, items: { type: [{ _id: false, feeitem: String, amount: Number }], default: undefined }, reversed: Date, reversedby: String }, { _id: false });
const T = String;
const schema = new mongoose.Schema({
  colid: { type: Number, required: true }, creditno: { type: T, required: true, unique: true },
  studentid: T, leadid: T, applicationid: T, applicationno: T, student: T, regno: T, email: { type: T, lowercase: true, trim: true }, phone: T,
  academicyear: T, admissionyear: T, regulation: T, program: T, programcode: T, semester: T, section: T,
  feegroup: T, feecategory: T, feeitem: T, feetype: T,
  amount: { type: Number, required: true, min: 0.01 }, used: { type: Number, default: 0 }, balance: { type: Number, required: true, min: 0 },
  status: { type: T, enum: ['Available', 'Partly used', 'Utilized', 'On hold', 'Cancelled'], default: 'Available' }, holdreason: T,
  holds: { type: [hold], default: [] }, uses: { type: [use], default: [] }, rev: { type: Number, default: 0 },
  datepaid: { type: Date, required: true }, paymode: T, reference: T, chequenumber: T, paydetails: T, remarks: T,
  source: { type: T, enum: ['Counter', 'QR code', 'Provisional fee', 'Upload', 'Program transfer', 'Scholarship', 'Exam form', 'Cheque'], required: true }, sourceref: T,
  transactionid: T, receiptno: T, collectedby: T, collectedbyname: T,
  cancelreason: T, cancelledby: T, cancelledat: Date, history: { type: Array, default: [] }
}, { timestamps: true });
schema.index({ colid: 1, datepaid: -1 });
schema.index({ colid: 1, regno: 1 });
schema.index({ colid: 1, email: 1 });
schema.index({ colid: 1, leadid: 1 });
schema.index({ colid: 1, 'uses.ref': 1 });
schema.index({ colid: 1, 'holds.ref': 1 });
schema.index({ sourceref: 1 }, { unique: true, partialFilterExpression: { sourceref: { $type: 'string' } } });
module.exports = mongoose.models.creditledgerds || mongoose.model('creditledgerds', schema);

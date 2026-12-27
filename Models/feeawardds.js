// Fees dashboard admin > Scholarships and concessions. A rule says who gets what; an award is one rule given to one student.
const mongoose = require('mongoose');
const S = (type = String, x = {}) => ({ type, ...x }), KIND = S(String, { enum: ['Scholarship', 'Concession'], required: true });
const rule = new mongoose.Schema({
  colid: S(Number, { required: true }), kind: KIND, name: S(String, { required: true }),
  // Blank programcode, category, gender or semester means everyone.
  academicyear: S(String, { required: true }), program: String, programcode: String, category: String, gender: String, semester: String,
  valuetype: S(String, { enum: ['Amount', 'Percent'], default: 'Amount' }), value: S(Number, { required: true, min: 0.01 }), feegroup: String, feeitem: String,
  autoexisting: S(Boolean, { default: false }), autonew: S(Boolean, { default: false }), active: S(Boolean, { default: true }), remarks: String,
  scopekey: S(String, { required: true }), createdby: String, createdbyname: String, updatedby: String
}, { timestamps: true });
rule.index({ colid: 1, kind: 1, academicyear: 1 }); rule.index({ colid: 1, scopekey: 1 }, { unique: true });
const award = new mongoose.Schema({
  colid: S(Number, { required: true }), kind: KIND, awardno: S(String, { required: true, unique: true }), ruleid: S(String, { required: true }), rulename: String,
  // Set only while the award is active, so one student can never hold the same rule twice.
  livekey: String,
  studentid: S(String, { required: true }), student: String, regno: String, email: String, phone: String, address: String, fathername: String,
  academicyear: String, admissionyear: String, regulation: String, program: String, programcode: String, semester: String, section: String, category: String, gender: String, quota: String,
  valuetype: String, value: Number, amount: S(Number, { required: true, min: 0.01 }), feegroup: String, feeitem: String, feeamount: Number, ledgerid: String, ledgercreated: Boolean, creditid: String, creditno: String,
  source: S(String, { enum: ['Existing students', 'New admission', 'Chosen by staff', 'Excel'] }), status: S(String, { enum: ['Active', 'Cancelled'], default: 'Active' }), remarks: String,
  awarddate: S(Date, { required: true }), createdby: String, createdbyname: String, cancelreason: String, cancelledby: String, cancelledat: Date
}, { timestamps: true });
award.index({ livekey: 1 }, { unique: true, partialFilterExpression: { livekey: { $type: 'string' } } }); award.index({ colid: 1, kind: 1, awarddate: -1 }); award.index({ colid: 1, studentid: 1 }); award.index({ colid: 1, ruleid: 1, status: 1 });
const letter = new mongoose.Schema({ colid: S(Number, { required: true }), kind: KIND, title: String, body: String, signatory: String, updatedby: String }, { timestamps: true });
letter.index({ colid: 1, kind: 1 }, { unique: true });
// One ledger for one student and semester is created at a time.
const lock = new mongoose.Schema({ key: S(String, { required: true, unique: true }), until: S(Date, { required: true }) });
const m = (n, s) => mongoose.models[n] || mongoose.model(n, s);
module.exports = { AwardRule: m('feeawardruleds', rule), Award: m('feeawardds', award), AwardLetter: m('feeawardletterds', letter), LedgerLock: m('feeledgerlockds', lock) };

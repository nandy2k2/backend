// CRM 2 Admin Dashboard 2 > Enrollment: reg no rules, the record of every lead made a student, and admission letter templates.
const mongoose = require('mongoose');
const T = String, by = { createdby: T, createdbyname: T, updatedby: T };
// Blank programcode = every program, blank academicyear = every year. The closest rule is used.
const rule = new mongoose.Schema({ colid: { type: Number, required: true }, academicyear: { type: T, default: '' }, program: T, programcode: { type: T, default: '' }, format: { type: T, required: true }, digits: { type: Number, default: 4 }, start: { type: Number, default: 1 }, active: { type: Boolean, default: true }, scopekey: { type: T, required: true }, ...by }, { timestamps: true });
rule.index({ colid: 1, scopekey: 1 }, { unique: true });
const step = { _id: false, state: { type: T, enum: ['Waiting', 'Done', 'Not needed', 'Problem'], default: 'Waiting' }, message: T };
const enrollment = new mongoose.Schema({
  colid: { type: Number, required: true }, leadid: { type: T, required: true }, studentid: { type: T, required: true }, applicationid: T, applicationno: T, applicationids: [T],
  student: T, regno: T, email: T, leademail: T, phone: T, photo: T, academicyear: T, admissionyear: T, program: T, programcode: T, semester: T, section: T, quota: T, category: T, gender: T, department: T,
  chosenprogram: T, chosenprogramcode: T, chosenyear: T, sameprogram: Boolean, fields: [T], documents: [T],
  // What was asked for. The steps can be run again safely if one of them had a problem.
  want: { ledger: Boolean, awards: [T], concessions: { type: [{ _id: false, name: T, feeitem: T, valuetype: T, value: Number, reason: T }], default: [] } },
  steps: { payments: step, credit: step, ledger: step, awards: step }, ledgercount: Number, ledgertotal: Number, credit: Number,
  awards: { type: [{ _id: false, key: T, kind: T, name: T, ok: Boolean, amount: Number, awardid: T, message: T }], default: [] }, letterno: T, enrolledat: Date, ...by
}, { timestamps: true });
enrollment.index({ colid: 1, leadid: 1 }, { unique: true }); enrollment.index({ colid: 1, enrolledat: -1 }); enrollment.index({ colid: 1, regno: 1 });
const letter = new mongoose.Schema({ colid: { type: Number, required: true }, name: { type: T, required: true }, namekey: { type: T, required: true }, title: T, body: T, fields: [T], feestructure: Boolean, feenote: T, signatory: T, footer: T, isdefault: Boolean, ...by }, { timestamps: true });
letter.index({ colid: 1, namekey: 1 }, { unique: true });
const m = (n, s) => mongoose.models[n] || mongoose.model(n, s);
module.exports = { RegnoRule: m('crm2regnoruleds', rule), Enrollment: m('crm2enrollmentds', enrollment), LetterTemplate: m('crm2admissionletterds', letter) };

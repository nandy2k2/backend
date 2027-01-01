// Payroll dashboard 2 > Payroll processing: one record for each payment of frozen salaries, and how payslips and Form 16 look.
const mongoose = require('mongoose');
const { Schema } = mongoose, colid = { type: Number, required: true }, model = (name, s) => mongoose.models[name] || mongoose.model(name, s);
// amount is what this run paid; earlier is what was already paid from Salary sheet or a NEFT file before it.
const row = new Schema({ slipid: String, empid: String, employee: String, department: String, designation: String, role: String, gross: Number, deductions: Number, net: Number, earlier: { type: Number, default: 0 }, earlierdate: String, amount: { type: Number, default: 0 }, reference: String }, { _id: false });
const run = new Schema({
  colid, runno: { type: String, required: true }, period: { type: String, required: true }, date: { type: String, required: true }, mode: String, ledger: { type: String, default: '' }, ledgername: String, reference: String, remarks: String, frozenat: Date, frozenby: String,
  rows: { type: [row], default: [] }, employees: Number, net: Number, amount: Number, earlier: Number, status: { type: String, enum: ['Processing', 'Processed', 'Undoing', 'Undone'], default: 'Processing' },
  posting: { state: { type: String, enum: ['Pending', 'Posted', 'Undone'], default: 'Pending' }, reason: { type: String, default: '' }, at: Date, by: String },
  vouchers: { type: [new Schema({ id: String, voucherno: String, vouchertype: String, date: String, amount: Number }, { _id: false })], default: [] }, user: String, name: String, at: Date, undoneby: String, undoneat: Date, reason: String
}, { timestamps: true });
run.index({ colid: 1, runno: 1 }, { unique: true });
run.index({ colid: 1, period: 1 });
const paper = new Schema({ colid, kind: { type: String, required: true }, values: Schema.Types.Mixed, user: String }, { timestamps: true, minimize: false });
paper.index({ colid: 1, kind: 1 }, { unique: true });
module.exports = { Run: model('payrollrun2ds', run), Paper: model('payrollpaper2ds', paper) };

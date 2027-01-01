// Payroll dashboard 2: one salary per employee and month, the employee ledger, NEFT files, bank layouts and the change log.
// Salary structures, assignments and bank accounts stay in the existing HR models.
const mongoose = require('mongoose');
const { Schema } = mongoose, id = Schema.Types.ObjectId, colid = { type: Number, required: true };
const model = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);

const line = new Schema({ item: String, group: String, kind: { type: String, enum: ['Fixed', 'Variable', 'Loss of pay', 'Statutory', 'Adjustment'] }, type: { type: String, enum: ['Earning', 'Deduction'] }, amount: Number, remarks: String }, { _id: false });
const share = new Schema({ item: String, group: String, amount: Number, remarks: String }, { _id: false });
// A change made after processing: the original line stays, net is what it adds to (or takes from) the salary in hand.
const adjustment = new Schema({ source: String, sourcetype: String, change: Number, net: Number, group: String, reason: String, user: String, at: Date, withpassword: Boolean }, { _id: false });
const slip = new Schema({
  colid, empid: { type: String, required: true }, employee: String, department: String, designation: String,
  period: { type: String, required: true }, month: String, year: String, structure: String, structureid: String, duedate: String,
  unpaiddays: { type: Number, default: 0 }, days: Number, variable: { type: [line], default: [] }, lines: { type: [line], default: [] }, detail: Schema.Types.Mixed,
  gross: { type: Number, default: 0 }, deductions: { type: Number, default: 0 }, net: { type: Number, default: 0 },
  // CTC of the month = earnings - loss of pay + what the institution pays for the employee.
  employer: { type: [share], default: [] }, ctc: Number, adjustments: { type: [adjustment], default: [] },
  status: { type: String, enum: ['Draft', 'Processing', 'Processed'], default: 'Draft' }, claimedat: Date,
  paid: { type: Number, default: 0 }, paydate: { type: String, default: '' }, batchid: { type: String, default: '' }, processedby: String, processedat: Date, user: String,
  // Payroll processing: the run that paid this frozen salary, with the payment and both dates.
  payrunid: { type: String, default: '' }, payrun: Schema.Types.Mixed
}, { timestamps: true });
slip.index({ colid: 1, empid: 1, period: 1 }, { unique: true });
slip.index({ colid: 1, period: 1 });

// amount, paid and balance are signed: earnings are plus, deductions are minus. The sum of balances is what is still to be paid.
const ledger = new Schema({
  colid, empid: { type: String, required: true }, employee: String, department: String, designation: String,
  date: { type: String, required: true }, item: { type: String, required: true }, group: String, type: { type: String, enum: ['Earning', 'Deduction'], required: true },
  amount: { type: Number, required: true }, paid: { type: Number, default: 0 }, balance: { type: Number, required: true }, duedate: String, paydate: { type: String, default: '' },
  source: { type: String, enum: ['Salary', 'Manual', 'Attendance'], default: 'Manual' }, period: { type: String, default: '' }, slipid: id, mode: String, reference: String, remarks: String,
  payments: { type: [new Schema({ date: String, amount: Number, mode: String, reference: String, batchid: String, user: String }, { _id: false })], default: [] }, user: String
}, { timestamps: true });
ledger.index({ colid: 1, empid: 1, date: 1 });
ledger.index({ colid: 1, slipid: 1 });

const neft = new Schema({
  colid, batchno: { type: String, required: true }, period: String, format: Schema.Types.Mixed, debit: Schema.Types.Mixed, valuedate: String, narration: String,
  rows: { type: [Schema.Types.Mixed], default: [] }, total: Number, status: { type: String, enum: ['Open', 'Paying', 'Paid', 'Cancelled'], default: 'Open' }, reference: String, paydate: String, reason: String, user: String
}, { timestamps: true });
neft.index({ colid: 1, batchno: 1 }, { unique: true });

const format = new Schema({ colid, name: { type: String, required: true }, namekey: String, bank: String, filetype: String, delimiter: String, header: Boolean, dateformat: String, modeneft: String, modesame: String, columns: { type: [Schema.Types.Mixed], default: [] }, user: String }, { timestamps: true });
format.index({ colid: 1, namekey: 1 }, { unique: true });
const log = new Schema({ colid, action: String, detail: String, period: String, user: String, name: String }, { timestamps: true });
log.index({ colid: 1, createdAt: -1 });

module.exports = { Slip: model('payrollslip2ds', slip), Ledger: model('payrollledger2ds', ledger), Neft: model('payrollneft2ds', neft), Format: model('payrollbankformat2ds', format), Log: model('payrolllog2ds', log) };

// Payroll dashboard 2: tax settings, employee numbers, tax declarations with proofs, the TDS, PF and ESI ledgers, challans and filings.
const mongoose = require('mongoose');
const { Schema } = mongoose, id = Schema.Types.ObjectId, colid = { type: Number, required: true }, empid = { type: String, required: true }, str = { type: String, default: '' };
const model = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);

const settings = new Schema({ colid: { type: Number, required: true, unique: true }, values: Schema.Types.Mixed, user: String }, { timestamps: true });
// opening holds what was paid earlier in that tax year outside Payroll dashboard 2.
const person = new Schema({ colid, empid, pan: str, uan: str, pfnumber: str, esinumber: str, dob: str, pf: { type: String, default: 'Auto' }, pfbasis: str, eps: { type: String, default: 'Auto' }, vpf: { type: Number, default: 0 }, esi: { type: String, default: 'Auto' }, pt: { type: String, default: 'Auto' }, disability: { type: Boolean, default: false }, openings: { type: Schema.Types.Mixed, default: {} }, user: String }, { timestamps: true, minimize: false });
person.index({ colid: 1, empid: 1 }, { unique: true });
const declaration = new Schema({
  colid, empid, employee: String, taxyear: { type: String, required: true }, status: { type: String, enum: ['Draft', 'Submitted', 'Approved', 'Sent back'], default: 'Draft' },
  regime: { type: String, enum: ['New', 'Old'], default: 'New' }, claims: Schema.Types.Mixed, flags: Schema.Types.Mixed, rents: { type: [Schema.Types.Mixed], default: [] }, lender: str, lenderpan: str, previous: Schema.Types.Mixed, otherincome: { type: Number, default: 0 },
  approved: Schema.Types.Mixed, rentapproved: Boolean, remarks: str, submittedat: Date, reviewedat: Date, reviewedby: str, version: { type: Number, default: 0 }
}, { timestamps: true });
declaration.index({ colid: 1, empid: 1, taxyear: 1 }, { unique: true });
const proof = new Schema({ colid, empid, taxyear: String, head: String, name: String, mime: String, size: Number, store: String, key: String, bucket: String, region: String, data: Buffer, user: String }, { timestamps: true });
proof.index({ colid: 1, empid: 1, taxyear: 1 });

// One row for each employee, month and kind: this is the TDS, PF, ESI or professional tax (PT) ledger. Amounts are positive.
const entry = new Schema({
  colid, kind: { type: String, enum: ['TDS', 'PF', 'ESI', 'PT'], required: true }, empid, employee: String, department: String, designation: String, period: { type: String, required: true }, taxyear: String, slipid: { type: id, required: true }, date: String,
  wages: Number, share: { type: Number, default: 0 }, employer: { type: Number, default: 0 }, total: { type: Number, required: true }, detail: Schema.Types.Mixed, duedate: String, challanid: { type: String, default: '' }, user: String
}, { timestamps: true });
entry.index({ colid: 1, kind: 1, slipid: 1 }, { unique: true });
entry.index({ colid: 1, kind: 1, period: 1 });
entry.index({ colid: 1, empid: 1, period: 1 });
const challan = new Schema({ colid, kind: String, period: String, taxyear: String, number: String, bsr: str, date: String, amount: Number, interest: Number, fee: Number, total: Number, entries: Number, detail: Schema.Types.Mixed, status: { type: String, enum: ['Saving', 'Paid', 'Cancelled'], default: 'Saving' }, reason: str, user: String }, { timestamps: true });
challan.index({ colid: 1, kind: 1, period: 1 });
const filing = new Schema({ colid, kind: String, period: String, taxyear: String, number: String, date: String, user: String }, { timestamps: true });
filing.index({ colid: 1, kind: 1, period: 1 }, { unique: true });

module.exports = { Settings: model('payrolltaxsettings', settings), Person: model('payrolltaxpersons', person), Declaration: model('payrolltaxdeclarations', declaration), Proof: model('payrolltaxproofs', proof), Entry: model('payrollstatledger', entry), Challan: model('payrollstatchallans', challan), Filing: model('payrollstatfilings', filing) };

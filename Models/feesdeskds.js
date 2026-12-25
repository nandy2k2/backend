// Fees dashboard admin: refund workflow and refunds (several fee items in one request), and post-dated cheques (PDC).
const mongoose = require('mongoose'), Any = mongoose.Schema.Types.Mixed, opt = { timestamps: true };
const level = new mongoose.Schema({ title: String, kind: { type: String, enum: ['Users', 'Role'] }, emails: [String], role: String }, { _id: false });
const who = { student: String, regno: String, studentid: String, email: String, phone: String, address: String, academicyear: String, admissionyear: String, regulation: String, program: String, programcode: String, semester: String, section: String };

const flow = new mongoose.Schema({ colid: { type: Number, required: true }, name: { type: String, required: true }, programcode: { type: String, default: '' }, program: { type: String, default: '' }, allowSelfApproval: { type: Boolean, default: false }, levels: [level], updatedby: String }, opt);
flow.index({ colid: 1, programcode: 1 }, { unique: true });

const refundItem = new mongoose.Schema({ ledgerid: String, academicyear: String, semester: String, programcode: String, feegroup: String, feecategory: String, feeitem: String, paid: Number, requested: Number, amount: Number }, { _id: false });
const refund = new mongoose.Schema({ colid: { type: Number, required: true }, refundno: { type: String, required: true, unique: true }, requestref: { type: String, required: true, unique: true }, ...who, items: [refundItem], requested: Number, amount: Number, reason: String,
  state: { type: String, enum: ['Submitted', 'In Review', 'Approved', 'Rejected', 'Withdrawn', 'Paid'], default: 'Submitted' }, flowname: String, levels: [level], allowSelfApproval: Boolean, currentLevel: { type: Number, default: 0 }, requestdate: Date, approvedat: Date, approvedby: String,
  receiptno: String, refunddate: Date, paymode: String, reference: String, chequenumber: String, chequedate: Date, bankname: String, accountname: String, paidfrom: String, denominations: [{ _id: false, note: Number, count: Number }], paydetails: String, payremarks: String, paidby: String, paidbyname: String,
  createdby: String, createdbyname: String, history: [Any], rev: { type: Number, default: 0 } }, opt);
refund.index({ colid: 1, state: 1 }); refund.index({ colid: 1, 'items.ledgerid': 1 }); refund.index({ colid: 1, requestdate: -1 });

// An item without a ledgerid is a fee of the fee structure that is not in the student ledger yet.
const pdcItem = new mongoose.Schema({ ledgerid: { type: String, default: '' }, feeid: { type: String, default: '' }, academicyear: String, semester: String, program: String, programcode: String, regulation: String, feegroup: String, feecategory: String, feeitem: String, balance: Number, amount: Number }, { _id: false });
const pdc = new mongoose.Schema({ colid: { type: Number, required: true }, sourceref: { type: String, required: true, unique: true }, receiptno: { type: String, required: true }, ...who, chequenumber: String, bankname: String, branch: String, accountholder: String, chequedate: Date, submitteddate: Date, amount: Number, items: [pdcItem], remarks: String,
  status: { type: String, enum: ['Pending', 'Realised', 'Bounced', 'Returned'], default: 'Pending' }, realiseddate: Date, transactionid: String, feereceiptno: String, closedreason: String, closeddate: Date, receivedby: String, receivedbyname: String, history: [Any], rev: { type: Number, default: 0 } }, opt);
pdc.index({ colid: 1, status: 1, chequedate: 1 }); pdc.index({ colid: 1, studentid: 1 }); pdc.index({ colid: 1, receiptno: 1 });
// A student moved to another program. carried went to the credit ledger, administrative was kept, waived is the old balance set to 0.
const moved = new mongoose.Schema({ ledgerid: String, academicyear: String, semester: String, programcode: String, feegroup: String, feecategory: String, feeitem: String, amount: Number, paid: Number, balance: Number, available: Number, carried: Number, administrative: Number }, { _id: false });
const newFee = new mongoose.Schema({ feeid: String, ledgerid: String, feegroup: String, feecategory: String, feeitem: String, amount: Number }, { _id: false });
const transfer = new mongoose.Schema({ colid: { type: Number, required: true }, transferno: { type: String, required: true, unique: true }, requestref: { type: String, required: true, unique: true }, ...who, toacademicyear: String, toregulation: String, toprogram: String, toprogramcode: String, tosemester: String, tosection: String,
  items: [moved], newfees: [newFee], totalpaid: Number, available: Number, carried: Number, administrative: Number, waived: Number, newtotal: Number, addedtoledger: Boolean, creditid: String, creditno: String, reason: String, transferdate: Date, createdby: String, createdbyname: String }, opt);
transfer.index({ colid: 1, transferdate: -1 }); transfer.index({ colid: 1, regno: 1 });
module.exports = { ProgramTransfer: mongoose.model('FeesProgramTransferds', transfer), RefundFlow: mongoose.model('FeesRefundFlowds', flow), Refund: mongoose.model('FeesRefundds', refund), Pdc: mongoose.model('FeesPdcds', pdc) };

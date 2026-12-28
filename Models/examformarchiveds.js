// Exam form submissions deleted by staff, kept with everything that was reversed: the form, its ledger entries and its exam roll entries.
const mongoose = require('mongoose'), Any = mongoose.Schema.Types.Mixed;
const schema = new mongoose.Schema({
  colid: { type: Number, required: true }, submissionid: { type: String, required: true }, academicyear: { type: String, required: true }, examcode: { type: String, required: true }, programcode: { type: String, required: true },
  exam: String, program: String, semester: String, section: String, student: String, regno: { type: String, required: true }, formid: String, formname: String, submittedat: Date, totalfee: { type: Number, default: 0 },
  submission: { type: Any, required: true }, labels: Any, ledger: { type: [Any], default: [] }, rolls: { type: [Any], default: [] }, keptrolls: { type: [Any], default: [] }, state3: Any,
  // Paid fees stay in the ledger as closed entries, because receipts and collection reports need them. Their money is in the credit ledger.
  closed: { type: [String], default: [] }, credited: { type: Number, default: 0 }, creditid: { type: String, default: '' }, creditno: { type: String, default: '' },
  reason: { type: String, required: true }, deletedby: { type: String, required: true }, deletedbyname: String, deletedat: { type: Date, required: true }
}, { timestamps: true, minimize: false });
schema.index({ colid: 1, submissionid: 1 }, { unique: true });
schema.index({ colid: 1, academicyear: 1, examcode: 1, programcode: 1, deletedat: -1 });
module.exports = mongoose.models.examformarchiveds || mongoose.model('examformarchiveds', schema);

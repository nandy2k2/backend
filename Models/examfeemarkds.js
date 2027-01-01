// A student whose exam fee the office marked as paid in the Exam conduct dashboard. It is a mark for the exam only: the student ledger
// is not changed. One record for each student and exam; taking the mark back keeps the record with active false.
const mongoose = require('mongoose');
const S = { type: String, trim: true, default: '' };
const schema = new mongoose.Schema({
  colid: { type: Number, required: true }, academicyear: { type: String, required: true, trim: true }, examcode: { type: String, required: true, trim: true }, examkey: { type: String, required: true }, regno: { type: String, required: true, trim: true }, regnokey: { type: String, required: true },
  student: S, programcode: S, semester: S, regulation: S,
  // reference: the ledger fee id. ledgerid is set when it was matched with an entry of the student ledger.
  reference: S, ledgerid: S, note: S, previousstatus: S, active: { type: Boolean, default: true }, markedby: S, markedat: Date,
  history: [{ _id: false, action: String, reference: String, note: String, by: String, at: Date }]
}, { timestamps: true });
schema.index({ colid: 1, academicyear: 1, examkey: 1, regnokey: 1 }, { unique: true });
schema.index({ colid: 1, ledgerid: 1 });
module.exports = mongoose.model('examfeemarkds', schema);

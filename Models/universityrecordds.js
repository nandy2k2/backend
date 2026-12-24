// University setup lists: trusts, campuses, NAD details, external institutes, BoS members and others. kind says which one; the fields of each
// kind are in services/universityRecordRules.js.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({ colid: { type: Number, required: true, index: true }, kind: { type: String, enum: ['trust', 'campus', 'social', 'director', 'nad', 'institute', 'teaching', 'admissionyear', 'admissiontype', 'eventtype', 'bos'], required: true }, uniquekey: { type: String, required: true }, data: { type: mongoose.Schema.Types.Mixed, default: {} }, user: String,
  // Only BoS members: Draft > Pending > Approved or Rejected
  approval: { status: String, submittedby: String, submittedat: Date, by: String, at: Date, remarks: String } }, { timestamps: true, minimize: false });
schema.index({ colid: 1, kind: 1, uniquekey: 1 }, { unique: true });
module.exports = mongoose.models.universityrecordds || mongoose.model('universityrecordds', schema);

// Per-lead fee adjustments made by counselors / admins in the CRM 2 lead edit screen. One row per lead and fee item
// (fee configuration _id). The lead portal fee structure uses the adjusted amount; 0 waives the item. Every change is
// kept in history for audit.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true },
  leadid: { type: mongoose.Schema.Types.ObjectId, required: true },
  academicyear: String, program: String, programcode: String,
  feeid: { type: String, required: true },
  semester: String, feegroup: String, feeitem: String,
  originalamount: { type: Number, required: true, min: 0 },
  amount: { type: Number, required: true, min: 0 },
  reason: { type: String, required: true, trim: true },
  adjustedby: String, adjustedbyname: String,
  history: { type: [{ _id: false, amount: Number, reason: String, by: String, at: Date }], default: [] }
}, { timestamps: true });
schema.index({ colid: 1, leadid: 1, feeid: 1 }, { unique: true });
module.exports = mongoose.models.crm2leadfeeadjustds || mongoose.model('crm2leadfeeadjustds', schema);

// Fees setup > Assign structure advanced: which fee structure applies to an admission year + academic year + program + semester
// + category + quota. Used only by Advanced fee collection. It never writes to Models/fees, so other screens do not charge it too.
const mongoose = require('mongoose'), s = { type: String, trim: true, default: '' }, need = { type: String, trim: true, required: true };
const schema = new mongoose.Schema({
  colid: { type: Number, required: true }, structureid: { type: mongoose.Schema.Types.ObjectId, required: true }, structurename: s,
  admissionyear: need, academicyear: need, institution: s, program: s, programcode: need, semester: need, category: need, quota: need, key: need, user: s
}, { timestamps: true });
schema.index({ colid: 1, key: 1 }, { unique: true });
schema.index({ colid: 1, structureid: 1 });
module.exports = mongoose.models.feestructureadvancedds || mongoose.model('feestructureadvancedds', schema);

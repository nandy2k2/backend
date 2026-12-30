// Entrance test fee of a program in an academic year (Fees dashboard admin > Fees setup > Entrance test fee).
// A program without a row here has no entrance test fee: applicants, leads and staff are not shown the option.
const mongoose = require('mongoose');
const req = { type: String, required: true, trim: true };
const schema = new mongoose.Schema({
  colid: { type: Number, required: true }, academicyear: req, program: req, programcode: req, amount: { type: Number, required: true, min: 0 },
  active: { type: String, enum: ['Yes', 'No'], default: 'Yes' }, description: { type: String, trim: true }, user: String
}, { timestamps: true });
schema.index({ colid: 1, academicyear: 1, programcode: 1 });
module.exports = mongoose.models.entrancefeeds || mongoose.model('entrancefeeds', schema);

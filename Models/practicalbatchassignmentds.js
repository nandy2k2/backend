// University setup > Practical batch assignment: the practical batches of a program semester in an academic year.
// These are not the exam batches (practicalbatchds), which belong to one examination.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true }, academicyear: { type: String, required: true, trim: true }, program: { type: String, required: true, trim: true }, programcode: { type: String, required: true, trim: true },
  semester: { type: String, required: true, trim: true }, batch: { type: String, required: true, trim: true }, uniquekey: { type: String, required: true }, user: String
}, { timestamps: true });
schema.index({ colid: 1, uniquekey: 1 }, { unique: true });
schema.index({ colid: 1, academicyear: 1 });
module.exports = mongoose.models.practicalbatchassignmentds || mongoose.model('practicalbatchassignmentds', schema);

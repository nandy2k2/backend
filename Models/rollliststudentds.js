const mongoose = require('mongoose');
const fields = ['tabname', 'course', 'semesteryear', 'status', 'submissiondate', 'branch', 'sno', 'regno', 'student', 'fathername', 'subjectcode', 'receiptno', 'receiptdate', 'feeasgiven', 'totalfee', 'remark', 'batch'];
const schema = new mongoose.Schema({
  colid: { type: Number, required: true, index: true },
  academicyear: { type: String, required: true }, examcode: { type: String, required: true }, exam: String,
  ...Object.fromEntries(fields.map(field => [field, { type: String, default: '', trim: true }]))
}, { timestamps: true });
schema.index({ colid: 1, academicyear: 1, examcode: 1, regno: 1, branch: 1, semesteryear: 1, status: 1 }, { unique: true });
module.exports = mongoose.model('rollliststudentds', schema);

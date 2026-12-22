// Pre Exam Ayurveda: exam schedule (course, type, date, time and percentage).
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true, index: true }, examid: { type: String, required: true },
  course: String, coursecode: String, type: { type: String, enum: ['Paper 1', 'Paper 2', 'Paper 3', 'Paper 4', 'Practical'] }, examdate: String, examtime: String, examendtime: String, percentage: Number,
  revision: { type: Number, default: 0 }, createdBy: String, updatedBy: String
}, { timestamps: true });
schema.index({ colid: 1, examid: 1, coursecode: 1, type: 1 }, { unique: true });
module.exports = mongoose.models.preexamayurvedaschedds || mongoose.model('preexamayurvedaschedds', schema);

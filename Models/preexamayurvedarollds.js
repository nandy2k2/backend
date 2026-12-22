// Pre Exam Ayurveda: exam roll (regular and remedial students added from Exam form entry).
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true, index: true }, examid: { type: String, required: true },
  studentid: String, regno: String, name: String, category: { type: String, enum: ['Regular', 'Remedial'] },
  courses: [{ _id: false, coursecode: String, course: String }],
  status: { type: String, enum: ['Pending', 'Approved'], default: 'Pending' }, approvedBy: String, approvedAt: Date, attendanceNote: String, seatno: String,
  createdBy: String
}, { timestamps: true });
schema.index({ colid: 1, examid: 1, studentid: 1 }, { unique: true });
schema.index({ colid: 1, seatno: 1 }, { unique: true, partialFilterExpression: { seatno: { $type: 'string' } } });
module.exports = mongoose.models.preexamayurvedarollds || mongoose.model('preexamayurvedarollds', schema);

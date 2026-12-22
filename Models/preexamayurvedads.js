// Pre Exam Ayurveda: an exam for one academic year, program and semester.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true, index: true }, examname: { type: String, required: true }, examcode: String,
  academicyear: String, program: String, programcode: String, semester: String, startdate: String, enddate: String, minattendance: { type: Number, default: 75 },
  studentids: { type: [String], default: undefined }, // only set by the dummy data generator: use these students instead of matching program and semester
  ticketspeciality: String, ticketstandard: String, // hall ticket lines; blank prints the program and exam month
  revision: { type: Number, default: 0 }, createdBy: String, updatedBy: String
}, { timestamps: true });
schema.index({ colid: 1, academicyear: 1, examname: 1 }, { unique: true });
module.exports = mongoose.models.preexamayurvedads || mongoose.model('preexamayurvedads', schema);

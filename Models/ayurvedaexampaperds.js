// Exam Ayurveda: one course paper of an exam, its question pattern and examiners 1-3.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true, index: true }, examid: { type: String, required: true, index: true },
  academicyear: String, program: String, programcode: String, semester: String, course: String, coursecode: String,
  startdate: String, enddate: String, passpercent: { type: Number, default: 50 },
  studentids: { type: [String], default: undefined }, // only set by the dummy data generator: use these students instead of matching program and semester
  pattern: { type: Array, default: [] }, totalmarks: Number,
  examiners: [{ _id: false, slot: Number, email: String, name: String, letterSentAt: Date, letterSentTo: String }],
  status: { type: String, enum: ['Open', 'Finalised'], default: 'Open' },
  finalrule: { type: mongoose.Schema.Types.Mixed, default: null }, finalisedBy: String, finalisedAt: Date,
  revision: { type: Number, default: 0 }, createdBy: String, updatedBy: String
}, { timestamps: true, minimize: false });
schema.index({ colid: 1, examid: 1, programcode: 1, semester: 1, coursecode: 1 }, { unique: true });
schema.index({ colid: 1, 'examiners.email': 1 });
module.exports = mongoose.models.ayurvedaexampaperds || mongoose.model('ayurvedaexampaperds', schema);

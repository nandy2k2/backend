// Exam Ayurveda: one examiner's marks sheet for a paper (all students, question-wise or total).
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true, index: true }, paperid: { type: String, required: true }, slot: { type: Number, enum: [1, 2, 3], required: true },
  examineremail: String, mode: { type: String, enum: ['question', 'total'], default: 'question' },
  entries: { type: mongoose.Schema.Types.Mixed, default: {} },
  submitted: { type: Boolean, default: false }, submittedAt: Date,
  revision: { type: Number, default: 0 }, updatedBy: String
}, { timestamps: true, minimize: false });
schema.index({ colid: 1, paperid: 1, slot: 1 }, { unique: true });
module.exports = mongoose.models.ayurvedaexamsheetds || mongoose.model('ayurvedaexamsheetds', schema);

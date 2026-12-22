// Exam Ayurveda: final summary marks of a paper, saved when the paper is finalised.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true, index: true }, paperid: { type: String, required: true }, studentid: String, regno: String, name: String,
  m1: mongoose.Schema.Types.Mixed, m2: mongoose.Schema.Types.Mixed, m3: mongoose.Schema.Types.Mixed, final: mongoose.Schema.Types.Mixed,
  outof: Number, result: String, note: String, rule: String
}, { timestamps: true });
schema.index({ colid: 1, paperid: 1, studentid: 1 }, { unique: true });
module.exports = mongoose.models.ayurvedaexamresultds || mongoose.model('ayurvedaexamresultds', schema);

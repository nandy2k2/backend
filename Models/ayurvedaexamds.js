// Exam Ayurveda: an examination (title, group, month, dates, fines). Not linked to fee collection.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true, index: true },
  university: { type: String, default: '' }, title: { type: String, required: true }, group: { type: String, enum: ['External', 'Internal', 'Repeater'], required: true },
  month: { type: String, required: true }, year: { type: Number, required: true },
  startdate: { type: String, required: true }, enddate: { type: String, required: true }, formfillingdate: { type: String, required: true },
  fineperday: { type: Number, default: 0 }, latefineperday: { type: Number, default: 0 },
  revision: { type: Number, default: 0 }, createdBy: String, updatedBy: String
}, { timestamps: true });
schema.index({ colid: 1, title: 1, month: 1, year: 1, group: 1 }, { unique: true });
module.exports = mongoose.models.ayurvedaexamds || mongoose.model('ayurvedaexamds', schema);

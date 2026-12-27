// University setup > Section master: the sections of a program and semester. Student forms and uploads read the active ones.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true }, program: { type: String, required: true, trim: true }, programcode: { type: String, required: true, trim: true },
  semester: { type: String, required: true, trim: true }, section: { type: String, required: true, trim: true }, active: { type: String, enum: ['Yes', 'No'], default: 'Yes' },
  uniquekey: { type: String, required: true }, user: String
}, { timestamps: true });
schema.index({ colid: 1, uniquekey: 1 }, { unique: true });
module.exports = mongoose.models.sectionmasterds || mongoose.model('sectionmasterds', schema);

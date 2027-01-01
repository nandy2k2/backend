// Examroll edit 3: what was changed on an exam roll entry, by whom and when.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({ colid: { type: Number, required: true }, rollid: { type: String, required: true }, regno: String, student: String, coursecode: String, examcode: String, action: String, changes: [{ _id: false, field: String, from: String, to: String }], by: String, at: { type: Date, default: Date.now } });
schema.index({ colid: 1, rollid: 1, at: -1 });
module.exports = mongoose.model('examrolledit3logds', schema);

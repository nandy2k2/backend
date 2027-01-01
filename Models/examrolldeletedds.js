// Examroll edit 4: a full copy of every deleted exam roll entry, so that it can be restored.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({ colid: { type: Number, required: true }, rollid: { type: String, required: true }, regno: String, regkey: String, student: String, exam: String, examcode: String, course: String, coursecode: String, academicyear: String, semester: String, entry: { type: mongoose.Schema.Types.Mixed, required: true }, by: String, at: { type: Date, default: Date.now }, restoredby: String, restoredat: Date });
schema.index({ colid: 1, regkey: 1, at: -1 });
module.exports = mongoose.model('examrolldeletedds', schema);

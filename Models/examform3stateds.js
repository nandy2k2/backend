// Exam form 3: one state per student and exam (Draft, Processing, Submitted, Failed).
const mongoose = require('mongoose');
const schema = new mongoose.Schema({ colid: Number, regno: String, academicyear: String, examcode: String, status: { type: String, default: 'Draft' }, snapshot: mongoose.Schema.Types.Mixed, result: mongoose.Schema.Types.Mixed, error: String }, { timestamps: true });
schema.index({ colid: 1, regno: 1, academicyear: 1, examcode: 1 }, { unique: true });
module.exports = mongoose.models.examform3state || mongoose.model('examform3state', schema);

const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true }, coursemapid: { type: mongoose.Schema.Types.ObjectId, required: true }, studentid: { type: mongoose.Schema.Types.ObjectId, required: true },
  ...Object.fromEntries(['academicyear', 'regulation', 'program', 'programcode', 'semester', 'course', 'coursecode', 'coursetype', 'student', 'regno', 'email', 'rollno'].map(field => [field, String])),
  fingerprint: { type: String, required: true }, status: { type: String, required: true }, weightedtotal: { type: Number, default: null },
  availableweightedtotal: { type: Number, default: null },
  configuredweightage: Number, componentcount: Number, completedcomponents: Number,
  subcomponents: [mongoose.Schema.Types.Mixed], components: [mongoose.Schema.Types.Mixed], issues: [String],
  processedat: { type: Date, required: true }, processedby: { type: String, required: true }
}, { timestamps: true });
schema.index({ colid: 1, coursemapid: 1, studentid: 1 }, { unique: true });
schema.index({ colid: 1, academicyear: 1 });
module.exports = mongoose.model('bpharmassessmentresultds', schema);

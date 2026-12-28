// Settings > GST data generator: one set of generated GST data per institution, and what is needed to delete it again.
const mongoose = require('mongoose'), Mixed = mongoose.Schema.Types.Mixed;
const schema = new mongoose.Schema({
  colid: { type: Number, required: true, unique: true }, tag: { type: String, required: true }, gstin: { type: String, required: true }, status: { type: String, enum: ['Running', 'Completed', 'Failed'], default: 'Running' },
  source: { type: String, enum: ['sample', 'accounts'], required: true }, financialyear: String, institution: String, newinstitution: Boolean, statecode: String, permonth: Number, inclusive: Boolean, extras: Boolean, choices: [Mixed],
  step: { type: Number, default: 0 }, busyAt: Date, done: [Mixed], error: String, data: { type: Mixed, default: {} }, result: Mixed, createdBy: String, finishedAt: Date
}, { timestamps: true, minimize: false });
module.exports = mongoose.models.indirecttaxdummyrunds || mongoose.model('indirecttaxdummyrunds', schema);

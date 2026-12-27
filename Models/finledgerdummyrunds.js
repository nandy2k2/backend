// Settings > Finance dummy data generator: one set of dummy data per institution, and what is needed to delete it again.
const mongoose = require('mongoose'), Mixed = mongoose.Schema.Types.Mixed;
const schema = new mongoose.Schema({
  colid: { type: Number, required: true, unique: true }, tag: { type: String, required: true }, status: { type: String, enum: ['Running', 'Completed', 'Failed'], default: 'Running' },
  financialyear: String, existingusers: Boolean, existingprograms: Boolean, programs: [Mixed], students: [Mixed], staff: [Mixed],
  step: { type: Number, default: 0 }, busyAt: Date, done: [Mixed], error: String, data: { type: Mixed, default: {} }, result: Mixed, createdBy: String, finishedAt: Date
}, { timestamps: true, minimize: false });
module.exports = mongoose.models.finledgerdummyrunds || mongoose.model('finledgerdummyrunds', schema);

// Settings > Menu dummy data generator: one set of dummy data per institution, with what it created so it can be deleted again.
const mongoose = require('mongoose'), Mixed = mongoose.Schema.Types.Mixed;
const schema = new mongoose.Schema({
  colid: { type: Number, required: true, unique: true }, tag: { type: String, required: true }, status: { type: String, enum: ['Running', 'Stopped', 'Completed', 'Failed'], default: 'Running' },
  program: Mixed, students: [Mixed], staff: [Mixed], step: { type: Number, default: 0 }, busyAt: Date, // busyAt to cutAt: see services/menuDummyRun.js
  beatAt: Date, claim: String, stop: Boolean, dirty: Boolean, cutAt: Date, done: [Mixed], error: String, data: { type: Mixed, default: {} }, exam: { type: Mixed, default: {} }, result: Mixed, createdBy: String, finishedAt: Date
}, { timestamps: true, minimize: false });
module.exports = mongoose.models.menudummyrunds || mongoose.model('menudummyrunds', schema);

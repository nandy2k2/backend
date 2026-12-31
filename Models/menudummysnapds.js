// Restore points of the Menu dummy data generator: the dummy records as they were just before a step, so that a step
// that was cut off, or is repeated, can be undone first. kind head: one per step. kind docs: records of one collection.
const mongoose = require('mongoose'), Mixed = mongoose.Schema.Types.Mixed;
const schema = new mongoose.Schema({ colid: { type: Number, required: true }, runid: { type: String, required: true }, kind: { type: String, enum: ['head', 'docs'], required: true }, step: { type: Number, required: true }, name: String, state: Mixed, parts: Mixed, docs: [Mixed] }, { timestamps: true, minimize: false });
schema.index({ runid: 1, kind: 1, step: 1, name: 1 });
module.exports = mongoose.models.menudummysnapds || mongoose.model('menudummysnapds', schema);

const mongoose = require('mongoose');
// Application number format: one row for each institution, used by every application form.
const setting = new mongoose.Schema({
  colid: { type: Number, required: true, unique: true },
  on: { type: Boolean, default: false }, format: { type: String, default: '' }, digits: { type: Number, default: 5 }, reset: { type: String, default: 'ay' },
  updatedby: String, updatedbyname: String
}, { timestamps: true });
// The last number used in each period (all, an academic year, a calendar year or a month).
const counter = new mongoose.Schema({ colid: { type: Number, required: true }, key: { type: String, required: true }, n: { type: Number, default: 0 } }, { timestamps: true });
counter.index({ colid: 1, key: 1 }, { unique: true });
module.exports = { Setting: mongoose.model('admissionnumbersettingds', setting), Counter: mongoose.model('admissionnumbercounterds', counter) };

const mongoose = require('mongoose');
const column = { _id: false, key: String, label: String, show: Boolean };
// One row for each institution. An empty column list means the receipt keeps its original columns.
const setting = new mongoose.Schema({
  colid: { type: Number, required: true, unique: true },
  counter: [column], ledger: [column],
  student: { admissionyear: { type: Boolean, default: false }, label: { type: String, default: 'Admission year' } },
  terms: { on: { type: Boolean, default: false }, title: { type: String, default: 'Terms and conditions' }, text: { type: String, default: '' } },
  number: { on: { type: Boolean, default: false }, format: { type: String, default: '' }, digits: { type: Number, default: 5 }, reset: { type: String, default: 'fy' } },
  updatedby: String, updatedbyname: String
}, { timestamps: true });
// The last number used in each period (all, a financial year, a year or a month).
const counter = new mongoose.Schema({ colid: { type: Number, required: true }, key: { type: String, required: true }, n: { type: Number, default: 0 } }, { timestamps: true });
counter.index({ colid: 1, key: 1 }, { unique: true });
module.exports = { Setting: mongoose.model('feereceiptsettingds', setting), Counter: mongoose.model('feereceiptcounterds', counter) };

const mongoose = require('mongoose');
const column = { _id: false, key: String, label: String, show: Boolean };
const student = { admissionyear: { type: Boolean, default: false }, label: { type: String, default: 'Admission year' } };
const terms = { on: { type: Boolean, default: false }, title: { type: String, default: 'Terms and conditions' }, text: { type: String, default: '' } };
const number = { on: { type: Boolean, default: false }, format: { type: String, default: '' }, digits: { type: Number, default: 5 }, reset: { type: String, default: 'fy' } };
// Receipts of the application, provisional admission and entrance test fee. own = false: they follow the Fees receipt settings.
const fee = { own: { type: Boolean, default: false }, heading: { type: String, default: '' }, counter: [column], student, terms, number };
// One row for each institution. An empty column list means the receipt keeps its original columns.
const setting = new mongoose.Schema({
  colid: { type: Number, required: true, unique: true },
  counter: [column], ledger: [column],
  student, terms, number, fees: { application: fee, provisional: fee, entrance: fee },
  updatedby: String, updatedbyname: String
}, { timestamps: true });
// The last number used in each period (all, a financial year, a year or a month). A fee with its own format has its own key, such as entrance:FY2027-28.
const counter = new mongoose.Schema({ colid: { type: Number, required: true }, key: { type: String, required: true }, n: { type: Number, default: 0 } }, { timestamps: true });
counter.index({ colid: 1, key: 1 }, { unique: true });
module.exports = { Setting: mongoose.model('feereceiptsettingds', setting), Counter: mongoose.model('feereceiptcounterds', counter) };

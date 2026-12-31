const mongoose = require('mongoose');
// Payroll dashboard 2 > Map ledgers: the accounting ledger of one salary item. type Employer uses two ledgers: the cost (account) and what is payable (due).
const schema = new mongoose.Schema({
  colid: { type: Number, required: true }, type: { type: String, enum: ['Earning', 'Deduction', 'Employer', 'Net'], required: true }, item: { type: String, required: true }, key: { type: String, required: true },
  account: { type: String, default: '' }, due: { type: String, default: '' }, user: String
}, { timestamps: true });
schema.index({ colid: 1, key: 1 }, { unique: true });
module.exports = mongoose.models.payrollledgermapds || mongoose.model('payrollledgermapds', schema);

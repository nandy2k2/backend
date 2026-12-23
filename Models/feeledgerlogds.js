// Change log for ledger entries added, edited, adjusted or deleted from Fees dashboard admin > Fees reports.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true }, ledgerid: String, action: String, screen: String, regno: String, student: String, feeitem: String,
  changes: [{ _id: false, field: String, from: mongoose.Schema.Types.Mixed, to: mongoose.Schema.Types.Mixed }],
  remarks: String, user: String, username: String
}, { timestamps: true });
schema.index({ colid: 1, createdAt: -1 });
schema.index({ colid: 1, ledgerid: 1 });
module.exports = mongoose.models.feeledgerlogds || mongoose.model('feeledgerlogds', schema);

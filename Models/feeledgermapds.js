const mongoose = require('mongoose');
// Fees dashboard admin > Ledger mapping: the accounting ledger of a fee head, or of a payment mode, for one program.
// programcode '' = all programs. A payment mode can also be set for one fee head only (feeitem filled).
const schema = new mongoose.Schema({
  colid: { type: Number, required: true }, type: { type: String, enum: ['fee', 'mode'], required: true }, key: { type: String, required: true },
  programcode: { type: String, default: '' }, feeitem: { type: String, default: '' }, paymode: { type: String, default: '' },
  account: { type: String, required: true }, user: String
}, { timestamps: true });
schema.index({ colid: 1, key: 1 }, { unique: true });
module.exports = mongoose.models.feeledgermapds || mongoose.model('feeledgermapds', schema);

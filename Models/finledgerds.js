const mongoose = require('mongoose');
// Records of the standalone Financial Accounting, Budgetary Control and Cost Accounting modules.
const schema = new mongoose.Schema({
  colid: { type: Number, required: true }, module: { type: String, required: true }, kind: { type: String, required: true }, key: { type: String, required: true },
  data: { type: mongoose.Schema.Types.Mixed, required: true }, revision: { type: Number, default: 0 }, void: { type: Boolean, default: false },
  createdBy: String, updatedBy: String
}, { timestamps: true, minimize: false });
schema.index({ colid: 1, kind: 1, key: 1 }, { unique: true, partialFilterExpression: { void: false } });
schema.index({ colid: 1, kind: 1, void: 1, 'data.date': 1 });
module.exports = mongoose.models.finledgerds || mongoose.model('finledgerds', schema);

const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true }, kind: { type: String, required: true }, key: { type: String, required: true },
  data: { type: mongoose.Schema.Types.Mixed, required: true }, revision: { type: Number, default: 0 },
  void: { type: Boolean, default: false }, user: String,
  lockversion: { type: Number, default: 0 },
  history: [{ actor: String, action: String, date: Date, before: mongoose.Schema.Types.Mixed, after: mongoose.Schema.Types.Mixed }]
}, { timestamps: true });
schema.index({ colid: 1, kind: 1, key: 1 }, { unique: true });
schema.index({ colid: 1, kind: 1, 'data.gstin': 1, 'data.period': 1 });
module.exports = mongoose.models.indirecttaxds || mongoose.model('indirecttaxds', schema);

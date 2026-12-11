const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  colid: { type: Number, required: true, index: true },
  actorname: String, actoremail: String, actorrole: String, identitysource: String,
  module: String, model: String, collection: String, operation: String,
  route: String, method: String, ipaddress: String, requestid: String,
  deletedcount: { type: Number, default: 0 }, capturedcount: { type: Number, default: 0 },
  deletedat: { type: Date, default: Date.now },
  recordids: [String], description: String, notes: String,
  source: { type: String, default: 'Automatic' },
  outcome: String, snapshotstatus: String
}, { timestamps: true, suppressReservedKeysWarning: true });
schema.index({ colid: 1, deletedat: -1 });
schema.index({ colid: 1, module: 1, actoremail: 1 });
module.exports = mongoose.models.deleteauditlogds || mongoose.model('deleteauditlogds', schema);

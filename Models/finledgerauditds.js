const mongoose = require('mongoose');
// Audit trail / user activity log for the standalone finance modules.
const schema = new mongoose.Schema({
  colid: { type: Number, required: true }, module: String, kind: String, recordid: String, label: String, action: String, actor: String, date: { type: Date, default: Date.now },
  reason: String, financialyear: String, beforeamount: Number, afteramount: Number, before: mongoose.Schema.Types.Mixed, after: mongoose.Schema.Types.Mixed
});
schema.index({ colid: 1, date: -1 });
schema.index({ colid: 1, recordid: 1 });
module.exports = mongoose.models.finledgerauditds || mongoose.model('finledgerauditds', schema);

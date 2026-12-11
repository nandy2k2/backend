const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true },
  eventid: { type: mongoose.Schema.Types.ObjectId, required: true },
  recordid: String, state: String,
  snapshot: mongoose.Schema.Types.Mixed
}, { timestamps: true });
schema.index({ colid: 1, eventid: 1, _id: 1 });
schema.index({ colid: 1, recordid: 1, eventid: 1 });
module.exports = mongoose.models.deleteauditrecordds || mongoose.model('deleteauditrecordds', schema);

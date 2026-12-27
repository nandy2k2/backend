// History of Menu System > User Allocation: who changed which role, in the present and in the linked institution.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true }, name: String, username: String, oldrole: String, targetcolid: Number, targetinstitution: String, targetusername: String, targetoldrole: String, role: { type: String, required: true }, user: String,
}, { timestamps: true });
schema.index({ colid: 1, createdAt: -1 });
module.exports = mongoose.models.userallocationds || mongoose.model('userallocationds', schema);

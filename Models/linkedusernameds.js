// Settings > Linked username mapping: one row says that a username of this institution (colid) may open the account
// targetusername of a linked institution (targetcolid). Both passwords are stored encrypted, never as plain text.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true }, username: { type: String, required: true }, password: { type: String, required: true }, role: String, name: String,
  targetcolid: { type: Number, required: true }, targetusername: { type: String, required: true }, targetpassword: { type: String, required: true }, targetrole: String, targetinstitution: String, addedby: String,
}, { timestamps: true });
schema.index({ colid: 1, username: 1, targetcolid: 1 }, { unique: true }); schema.index({ targetcolid: 1, targetusername: 1 });
module.exports = mongoose.models.linkedusernameds || mongoose.model('linkedusernameds', schema);

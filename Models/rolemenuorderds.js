const mongoose = require('mongoose');
// The order somebody arranged for the menu of one role in one institution. It only sorts the menu: which pages a role can
// open stays in menuaccessds. rolekey is the role in lower case, so there is one order for "Faculty" and "faculty".
const schema = new mongoose.Schema({
  colid: { type: Number, required: true }, rolekey: { type: String, required: true }, role: { type: String, required: true },
  groups: [{ _id: false, name: { type: String, required: true }, pages: [String] }], revision: { type: Number, default: 1 }, user: String
}, { timestamps: true });
schema.index({ colid: 1, rolekey: 1 }, { unique: true });
module.exports = mongoose.models.rolemenuorderds || mongoose.model('rolemenuorderds', schema);

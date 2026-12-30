const mongoose = require('mongoose');
// Colours of the filled application form PDF sent with emails: one row for each institution, used by every application form.
module.exports = mongoose.model('applicationpdfcoloursds', new mongoose.Schema({
  colid: { type: Number, required: true, unique: true },
  colours: { type: Map, of: String, default: {} }, updatedby: String, updatedbyname: String
}, { timestamps: true }));

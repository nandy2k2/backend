const mongoose = require('mongoose');
// Colours of the PDFs sent with emails, the filled application form (colours) and the fee receipt (receipt):
// one row for each institution, used by every application form.
module.exports = mongoose.model('applicationpdfcoloursds', new mongoose.Schema({
  colid: { type: Number, required: true, unique: true },
  colours: { type: Map, of: String, default: {} }, receipt: { type: Map, of: String, default: {} },
  // Logo, header and footer of the receipt: { logo, logolink, position, size, showname, header, footer }.
  receiptlayout: { type: mongoose.Schema.Types.Mixed, default: null }, updatedby: String, updatedbyname: String
}, { timestamps: true }));

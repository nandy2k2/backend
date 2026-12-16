const mongoose = require('mongoose');
const schema = new mongoose.Schema({ colid: { type: Number, required: true }, requestkey: { type: String, required: true }, fingerprint: String, label: String, academicyear: String, createdby: String, actors: mongoose.Schema.Types.Mixed, records: [mongoose.Schema.Types.Mixed], scenarios: [mongoose.Schema.Types.Mixed], walkthrough: [mongoose.Schema.Types.Mixed], vendorids: [String], prefix: String }, { timestamps: true });
schema.index({ colid: 1, createdby: 1, requestkey: 1 }, { unique: true });
module.exports = mongoose.model('purchasenewsamplebatch', schema);

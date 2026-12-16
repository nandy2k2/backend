const mongoose = require('mongoose');
const schema = new mongoose.Schema({
 colid: { type: Number, required: true }, owner: { type: String, required: true },
 name: String, hash: String, configid: String, key: String, size: Number,
 sections: [{ label: String, text: String, _id: false }]
}, { timestamps: true });
schema.index({ colid: 1, owner: 1, hash: 1 }, { unique: true });
module.exports = mongoose.model('neplmsavatardocumentds', schema);

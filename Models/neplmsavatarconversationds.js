const mongoose = require('mongoose');
const schema = new mongoose.Schema({
 colid: Number, owner: String, documentid: String, question: String, answer: String,
 provider: String, model: String, sources: [{ label: String, quote: String, _id: false }]
}, { timestamps: true });
schema.index({ colid: 1, owner: 1, documentid: 1, createdAt: -1 });
module.exports = mongoose.model('neplmsavatarconversationds', schema);

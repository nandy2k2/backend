// Pre Exam Ayurveda: letterhead, faculty and instructions printed on hall tickets, one record per institution.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true, unique: true }, name: String, address: String, email: String, website: String, faculty: String, instructions: [String],
  revision: { type: Number, default: 0 }, updatedBy: String
}, { timestamps: true });
module.exports = mongoose.models.preexamayurvedahallticketds || mongoose.model('preexamayurvedahallticketds', schema);

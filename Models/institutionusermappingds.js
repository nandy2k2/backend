const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true },
  institutionid: { type: mongoose.Schema.Types.ObjectId, required: true },
  institution: { type: String, required: true },
  userid: { type: mongoose.Schema.Types.ObjectId, required: true },
  username: { type: String, default: '' },
  useremail: { type: String, required: true },
  updatedby: { type: String, required: true }
}, { timestamps: true });
schema.index({ colid: 1, institutionid: 1, userid: 1 }, { unique: true });
module.exports = mongoose.model('institutionusermappingds', schema);

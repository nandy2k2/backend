const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true, index: true },
  title: { type: String, required: true, trim: true },
  instructions: { type: String, trim: true },
  gate: { type: String, trim: true },
  active: { type: String, enum: ['Yes', 'No'], default: 'Yes' },
  hosts: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  publickey: { type: String, required: true, unique: true },
  createdby: String,
  updatedby: String
}, { timestamps: true });
module.exports = mongoose.models.visitorpublicformds || mongoose.model('visitorpublicformds', schema);

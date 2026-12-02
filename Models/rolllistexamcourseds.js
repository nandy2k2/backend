const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true, index: true },
  academicyear: { type: String, required: true, trim: true },
  exam: { type: String, trim: true },
  examcode: { type: String, required: true, trim: true },
  branch: { type: String, required: true, trim: true },
  semester: { type: String, required: true, trim: true },
  course: { type: String, required: true, trim: true },
  coursecode: { type: String, required: true, trim: true },
  theory: { type: String, enum: ['Yes', 'No'], default: 'No' },
  practical: { type: String, enum: ['Yes', 'No'], default: 'No' },
  iap: { type: String, enum: ['Yes', 'No'], default: 'No' },
  iat: { type: String, enum: ['Yes', 'No'], default: 'No' }
}, { timestamps: true });
schema.index({ colid: 1, academicyear: 1, examcode: 1, branch: 1, semester: 1, coursecode: 1 }, { unique: true });
module.exports = mongoose.model('rolllistexamcourseds', schema);

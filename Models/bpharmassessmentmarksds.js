const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true, index: true },
  setupid: { type: mongoose.Schema.Types.ObjectId, ref: 'bpharmassessmentds', required: true },
  coursemapid: { type: mongoose.Schema.Types.ObjectId, ref: 'regulationcoursemapds', required: true },
  studentid: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  academicyear: { type: String, required: true }, regulation: { type: String, required: true },
  program: { type: String, required: true }, programcode: { type: String, required: true },
  semester: { type: String, required: true }, course: { type: String, required: true }, coursecode: { type: String, required: true },
  component: { type: String, required: true }, subcomponent: { type: String, required: true },
  student: { type: String, default: '' }, regno: { type: String, default: '' }, email: { type: String, default: '' }, rollno: { type: String, default: '' },
  noofquestions: { type: Number, required: true, min: 1 },
  subcomponenttotal: { type: Number, required: true, min: 0 }, weightage: { type: Number, required: true, min: 0, max: 100 },
  componenttotal: { type: Number, required: true, min: 0 }, componentweightage: { type: Number, required: true, min: 0, max: 100 },
  marks: [{ type: Number, min: 0, default: null }], total: { type: Number, min: 0, default: 0 },
  revision: { type: Number, default: 0 }, user: { type: String, required: true }
}, { timestamps: true });
schema.index({ colid: 1, setupid: 1, studentid: 1 }, { unique: true });
module.exports = mongoose.model('bpharmassessmentmarksds', schema);

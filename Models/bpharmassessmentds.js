const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: { type: Number, required: true, index: true },
  coursemapid: { type: mongoose.Schema.Types.ObjectId, ref: 'regulationcoursemapds', required: true },
  academicyear: { type: String, required: true, trim: true },
  regulation: { type: String, required: true, trim: true },
  program: { type: String, required: true, trim: true },
  programcode: { type: String, required: true, trim: true },
  semester: { type: String, required: true, trim: true },
  course: { type: String, required: true, trim: true },
  coursecode: { type: String, required: true, trim: true },
  coursetype: { type: String, default: '' },
  component: { type: String, required: true, trim: true },
  subcomponent: { type: String, required: true, trim: true },
  noofquestions: { type: Number, required: true, min: 1, validate: Number.isInteger },
  subcomponenttotal: { type: Number, required: true, min: 0 },
  weightage: { type: Number, required: true, min: 0, max: 100 },
  componenttotal: { type: Number, required: true, min: 0 },
  componentweightage: { type: Number, required: true, min: 0, max: 100 },
  user: { type: String, required: true }
}, { timestamps: true });
schema.index({ colid: 1, coursemapid: 1, component: 1, subcomponent: 1 }, { unique: true });
module.exports = mongoose.model('bpharmassessmentds', schema);

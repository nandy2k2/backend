const mongoose = require('mongoose');

const AdmissionValidationCriteriaSchema = new mongoose.Schema({
  colid: { type: Number, required: true },
  formname: { type: String, required: true, trim: true },
  formid: { type: String, required: true, trim: true },
  validationcriteria: { type: String, default: '' },
  mandatorycriteria: { type: String, default: '' },
  // The AI chosen in the form builder. Empty: the institution's default Gemini configuration.
  ai: { type: new mongoose.Schema({ provider: { type: String, enum: ['Claude', 'OpenAI', 'Gemini'] }, keyid: String, model: String, lasterror: String, lasterrorat: Date }, { _id: false }), default: undefined },
  user: String
}, { timestamps: true });

AdmissionValidationCriteriaSchema.index({ colid: 1, formid: 1 }, { unique: true });

module.exports = mongoose.model('admissionvalidationcriteria', AdmissionValidationCriteriaSchema);

const mongoose = require('mongoose');

const AdmissionDynamicFormSchema = new mongoose.Schema({
  colid: Number,
  formid: String,
  title: String,
  level: String,
  description: String,
  // Years offered on the first step (utils/admissionYears.js); empty means only its fallback year.
  academicyears: { type: [String], default: undefined },
  defaultacademicyear: String,
  // Programs on the first step: All, or Linked = only those assigned to the form (utils/admissionFormPrograms.js).
  programchoice: { type: String, enum: ['All', 'Linked'] },
  isactive: {
    type: String,
    default: 'Yes'
  },
  user: String
}, { timestamps: true });

AdmissionDynamicFormSchema.index({ colid: 1, formid: 1 }, { unique: true });

module.exports = mongoose.model('admissiondynamicform', AdmissionDynamicFormSchema);

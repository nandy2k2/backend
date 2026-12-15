const mongoose = require('mongoose');
const text = { type: String, required: true, trim: true };
const integer = max => ({ type: Number, required: true, min: 0, max, validate: Number.isSafeInteger });
const base = { colid: { type: Number, required: true }, academicyear: text, regulation: text };
const requirement = new mongoose.Schema({ ...base, programcode: text, program: text, semester: text, noofelectives: integer(1000) }, { timestamps: true });
requirement.index({ colid: 1, academicyear: 1, regulation: 1, programcode: 1, semester: 1 }, { unique: true });
const offering = new mongoose.Schema({
  ...base, elective: text, electivecode: text, offeredby: text,
  programs: { type: [new mongoose.Schema({ program: text, programcode: text }, { _id: false })], required: true, validate: v => v.length > 0 && v.length <= 1000 },
  semesters: { type: [String], required: true, validate: v => v.length > 0 && v.length <= 1000 && v.every(s => s.trim()) },
  capacity: integer(10000000)
}, { timestamps: true });
offering.index({ colid: 1, academicyear: 1, regulation: 1, electivecode: 1 }, { unique: true });
module.exports = {
  Requirement: mongoose.models.electiverequirementds || mongoose.model('electiverequirementds', requirement),
  Offering: mongoose.models.electiveofferingds || mongoose.model('electiveofferingds', offering)
};

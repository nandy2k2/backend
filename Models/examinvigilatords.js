// Invigilator dashboard: who can be given exam duties in an academic year, and the approval levels of UFM cases.
const mongoose = require('mongoose'), text = { type: String, trim: true, default: '' }, email = { type: String, trim: true, lowercase: true, required: true };
const person = new mongoose.Schema({ colid: { type: Number, required: true }, academicyear: { type: String, required: true, trim: true }, name: text, email, phone: text, department: text, maxduties: { type: Number, default: 0 }, off: [String], active: { type: String, enum: ['Yes', 'No'], default: 'Yes' }, user: text }, { timestamps: true });
person.index({ colid: 1, academicyear: 1, email: 1 }, { unique: true });
const level = new mongoose.Schema({ colid: { type: Number, required: true }, level: { type: Number, required: true, min: 1, max: 10 }, levelname: text, approvername: text, approveremail: email, active: { type: String, enum: ['Yes', 'No'], default: 'Yes' }, user: text }, { timestamps: true });
level.index({ colid: 1, approveremail: 1 }, { unique: true });
const model = (n, s) => mongoose.models[n] || mongoose.model(n, s);
module.exports = { Invigilator: model('examinvigilatords', person), UfmLevel: model('examufmlevelds', level) };

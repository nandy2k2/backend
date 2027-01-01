// Open electives of Academic coordinator dashboard 2 > Electives: the elective, the classes it is offered to, and how many
// open electives one class takes. Who takes them is kept in nepclassenrollmentds, like every other elective.
const mongoose = require('mongoose');
const text = { type: String, required: true, trim: true }, base = { colid: { type: Number, required: true }, academicyear: text };
const elective = new mongoose.Schema({ ...base, course: text, coursecode: text, codekey: text, description: { type: String, trim: true, default: '' }, credits: { type: Number, min: 0 }, seats: { type: Number, min: 0 }, status: { type: String, enum: ['Active', 'Inactive'], default: 'Active' }, user: String }, { timestamps: true });
elective.index({ colid: 1, academicyear: 1, codekey: 1 }, { unique: true });
// classkey is programcode|semester in small letters, with "Semester 3" and "3" the same.
const offer = new mongoose.Schema({ ...base, electiveid: { type: mongoose.Schema.Types.ObjectId, required: true }, program: text, programcode: text, semester: text, classkey: text, user: String }, { timestamps: true });
offer.index({ colid: 1, electiveid: 1, classkey: 1 }, { unique: true });
const limit = new mongoose.Schema({ ...base, classkey: text, noofelectives: { type: Number, required: true, min: 1 }, user: String }, { timestamps: true });
limit.index({ colid: 1, academicyear: 1, classkey: 1 }, { unique: true });
const M = (n, s) => mongoose.models[n] || mongoose.model(n, s);
module.exports = { OpenElective: M('openelectiveds', elective), OpenOffer: M('openelectiveofferds', offer), OpenLimit: M('openelectivelimitds', limit) };

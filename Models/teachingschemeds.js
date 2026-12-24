// Teaching schemes: hours a week for lecture (L), tutorial (T), practical (P) and self study (S), and the credits (C).
const mongoose = require('mongoose'), n = { type: Number, default: 0, min: 0 };
const schema = new mongoose.Schema({ colid: { type: Number, required: true, index: true }, name: { type: String, trim: true, required: true }, uniquekey: { type: String, required: true }, l: n, t: n, p: n, s: n, c: n, coursetype: { type: String, enum: ['Any', 'Theory', 'Practical'], default: 'Any' }, description: { type: String, trim: true, default: '' }, active: { type: String, enum: ['Yes', 'No'], default: 'Yes' }, user: String }, { timestamps: true });
schema.index({ colid: 1, uniquekey: 1 }, { unique: true });
module.exports = mongoose.models.teachingschemeds || mongoose.model('teachingschemeds', schema);

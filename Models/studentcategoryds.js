// University setup > Category master: General, SC, ST and so on. Student forms and uploads read the active ones.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({ colid: { type: Number, required: true }, category: { type: String, required: true, trim: true }, description: { type: String, trim: true, default: '' }, active: { type: String, enum: ['Yes', 'No'], default: 'Yes' }, uniquekey: { type: String, required: true }, user: String }, { timestamps: true });
schema.index({ colid: 1, uniquekey: 1 }, { unique: true });
module.exports = mongoose.models.studentcategoryds || mongoose.model('studentcategoryds', schema);

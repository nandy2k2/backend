const mongoose = require('mongoose');
const master = new mongoose.Schema({
  colid: { type: Number, required: true }, kind: { type: String, enum: ['categories', 'items', 'quotas'], required: true },
  name: { type: String, required: true, trim: true }, key: { type: String, required: true },
  description: String, active: { type: String, enum: ['Yes', 'No'], default: 'Yes' }, user: String
}, { timestamps: true });
master.index({ colid: 1, kind: 1, key: 1 }, { unique: true });
const semester = new mongoose.Schema({
  colid: { type: Number, required: true }, academicyear: { type: String, required: true },
  programid: { type: mongoose.Schema.Types.ObjectId, required: true }, institution: String,
  program: String, programcode: String, semester: { type: String, required: true }, user: String
}, { timestamps: true });
semester.index({ colid: 1, academicyear: 1, programid: 1, semester: 1 }, { unique: true });
module.exports = {
  Master: mongoose.models.feeconfigurationnewmasterds || mongoose.model('feeconfigurationnewmasterds', master),
  Semester: mongoose.models.feeconfigurationnewsemesterds || mongoose.model('feeconfigurationnewsemesterds', semester)
};

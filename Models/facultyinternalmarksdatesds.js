const mongoose = require('mongoose');
const schema = require('./conductexaminternalmarksentrydatesds').schema.clone();
schema.clearIndexes();
schema.add({ facultyemail: { type: String, required: true, trim: true, lowercase: true }, facultyname: { type: String, default: '' } });
schema.index({ colid: 1, academicyear: 1, regulation: 1, examcode: 1, programcode: 1, semester: 1, facultyemail: 1 }, { unique: true });
module.exports = mongoose.model('facultyinternalmarksdatesds', schema);

// Menu Students > Registration: one record for each student registered on that page. The student is in user, the fees in ledgerstud.
const mongoose = require('mongoose'), { Schema } = mongoose, R = { type: String, trim: true, required: true }, S = { type: String, trim: true };
const s = new Schema({ colid: { type: Number, required: true }, requestid: R, studentid: R, regno: R, name: R, gender: S, phone: S, city: S, admissionyear: S, academicyear: R, program: S, programcode: R, semester: R, feetype: R, source: S, total: { type: Number, default: 0 }, ledgerids: [String], date: R, user: S, username: S }, { timestamps: true });
s.index({ colid: 1, requestid: 1 }, { unique: true }); s.index({ colid: 1, date: -1 });
module.exports = mongoose.models.menuregistrationds || mongoose.model('menuregistrationds', s);

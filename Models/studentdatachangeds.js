// Repair and maintainance > Student data change: what was changed, before and after. Change: one student of one upload.
// Record: one student ledger or attendance record that got the new reg no or program.
const mongoose = require('mongoose'), { Schema } = mongoose, side = { regno: String, program: String, programcode: String };
const change = new Schema({ colid: { type: Number, required: true }, batch: { type: String, required: true }, mode: { type: String, enum: ['Excel', 'One student'], required: true }, rowNumber: Number, userid: { type: String, required: true }, email: String, name: String, regno: String, changes: [{ _id: false, field: String, label: String, from: String, to: String }], targets: [String], scope: String, by: String, byname: String, at: { type: Date, default: Date.now } });
change.index({ colid: 1, batch: 1, rowNumber: 1 }); change.index({ colid: 1, at: -1 });
const record = new Schema({ colid: { type: Number, required: true }, batch: { type: String, required: true }, changeid: { type: String, required: true }, target: { type: String, required: true }, recordid: { type: String, required: true }, label: String, student: String, email: String, before: side, after: side, state: { type: String, enum: ['Pending', 'Updated', 'Not updated'], default: 'Pending' }, note: String });
record.index({ colid: 1, batch: 1, target: 1, _id: 1 }); record.index({ colid: 1, target: 1, _id: -1 });
module.exports = { Change: mongoose.model('studentdatachangeds', change), Record: mongoose.model('studentdatachangerecordds', record) };

// Emails and WhatsApp messages sent to students (or parents) from the attendance cards of Faculty dashboard 3 and Academic coordinator dashboard 2.
const mongoose = require('mongoose');
const S = { type: String, trim: true };
const schema = new mongoose.Schema({
  colid: { type: Number, required: true }, channel: { type: String, enum: ['email', 'whatsapp'], required: true }, recipient: { type: String, enum: ['Student', 'Parent'], default: 'Student' },
  studentid: S, student: S, regno: S, academicyear: S, programcode: S, semester: S, coursecodes: [S], to: S, subject: S, text: String,
  status: { type: String, enum: ['Sending', 'Sent', 'Failed', 'Unconfirmed'], default: 'Sending' }, error: S, percentage: Number, streak: Number, sentby: S, sentbyname: S
}, { timestamps: true });
schema.index({ colid: 1, createdAt: -1 });
schema.index({ colid: 1, studentid: 1, channel: 1, recipient: 1, createdAt: -1 });
module.exports = mongoose.models.attendancealertds || mongoose.model('attendancealertds', schema);

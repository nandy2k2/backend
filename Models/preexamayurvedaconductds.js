// Pre Exam Ayurveda, exam conduct: examiner invites, syllabus / paper format files, submitted papers, answer book barcodes and internal marks.
// Files (syllabus, format, question images) stay in the database, not on a public URL, because question papers are confidential.
const mongoose = require('mongoose');
const make = (name, fields, indexes) => {
  if (mongoose.models[name]) return mongoose.models[name];
  const schema = new mongoose.Schema({ colid: { type: Number, required: true, index: true }, examid: { type: String, required: true }, ...fields, createdBy: String, updatedBy: String }, { timestamps: true, minimize: false });
  indexes.forEach(([keys, options]) => schema.index(keys, options));
  return mongoose.model(name, schema);
};
const Invite = make('preexamayurvedainviteds', {
  course: String, coursecode: String, coursetype: String, email: String, name: String, type: { type: String, enum: ['External', 'Internal'] }, fromdate: String, todate: String,
  status: { type: String, enum: ['Draft', 'Sent for approval', 'Approved', 'Rejected', 'Cancelled'], default: 'Draft' }, notify: { type: Boolean, default: false }, reason: String, decidedBy: String, decidedAt: Date,
  notifiedAt: Date, notifyError: String, orderSentAt: Date, whatsappAt: Date, cancelledBy: String, cancelledAt: Date, revision: { type: Number, default: 0 }
}, [[{ colid: 1, examid: 1, coursecode: 1, email: 1 }, { unique: true }], [{ colid: 1, email: 1, status: 1 }]]);
// Every email and WhatsApp message tried for an invite, sent or failed. Kept when the invite is deleted.
const Message = make('preexamayurvedamessageds', {
  inviteid: String, channel: { type: String, enum: ['Email', 'WhatsApp'] }, kind: { type: String, enum: ['Invitation', 'Order', 'Cancellation'] }, to: String, name: String, course: String, coursecode: String, coursetype: String,
  subject: String, body: String, status: { type: String, enum: ['Sent', 'Failed', 'Unconfirmed'] }, error: String, messageid: String
}, [[{ colid: 1, examid: 1, createdAt: -1 }, {}], [{ colid: 1, inviteid: 1 }, {}]]);
const CourseFile = make('preexamayurvedacoursefileds', { coursecode: String, course: String, kind: { type: String, enum: ['syllabus', 'format'] }, fileid: String, name: String, size: Number }, [[{ colid: 1, examid: 1, coursecode: 1, kind: 1 }, { unique: true }]]);
const File = make('preexamayurvedafileds', { purpose: { type: String, enum: ['course', 'question'] }, coursecode: String, inviteid: String, name: String, mime: String, size: Number, data: Buffer }, []);
const Paper = make('preexamayurvedapaperds', {
  inviteid: String, course: String, coursecode: String, type: String, email: String, name: String, format: { type: String, enum: ['bams', 'nursing', 'bca'], default: 'bams' }, pattern: [{ _id: false, no: Number, part: String, title: String, count: Number, marks: Number, attempt: Number, choice: Boolean }], instructions: String,
  questions: [{ _id: false, no: String, section: Number, marks: Number, text: String, options: [String], answer: String, images: [String] }],
  status: { type: String, enum: ['Draft', 'Submitted', 'Accepted', 'Rejected'], default: 'Draft' }, submittedAt: Date, remark: String, decidedBy: String, decidedAt: Date, revision: { type: Number, default: 0 }
}, [[{ colid: 1, inviteid: 1, type: 1 }, { unique: true }]]);
const Barcode = make('preexamayurvedabarcodeds', { coursecode: String, type: String, studentid: String, code: String }, [[{ colid: 1, code: 1 }, { unique: true }], [{ colid: 1, examid: 1, coursecode: 1, type: 1, studentid: 1 }, { unique: true }]]);
const Marks = make('preexamayurvedamarkds', {
  kind: { type: String, enum: ['Internal', 'Elective', 'Practical'] }, course: String, coursecode: String, maxmarks: Number, passpercent: Number, source: String, entries: { type: mongoose.Schema.Types.Mixed, default: {} },
  submitted: { type: Boolean, default: false }, submittedAt: Date, reopenReason: String, revision: { type: Number, default: 0 }
}, [[{ colid: 1, examid: 1, coursecode: 1 }, { unique: true }]]);
module.exports = { Invite, Message, CourseFile, File, Paper, Barcode, Marks };

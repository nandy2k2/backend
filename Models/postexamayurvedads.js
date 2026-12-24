// Ayurveda Post Exam and Ayurveda Marks. New collections, linked to a Pre Exam Ayurveda exam by examid and to its approved students by studentid.
const mongoose = require('mongoose'), Mixed = mongoose.Schema.Types.Mixed;
const make = (name, fields, indexes) => {
  if (mongoose.models[name]) return mongoose.models[name];
  const schema = new mongoose.Schema({ colid: { type: Number, required: true, index: true }, examid: { type: String, required: true }, coursecode: String, course: String, ...fields, createdBy: String, updatedBy: String }, { timestamps: true, minimize: false });
  indexes.forEach(([keys, options]) => schema.index(keys, options));
  return mongoose.model(name, schema);
};
const perCourse = { colid: 1, examid: 1, coursecode: 1 }, revision = { type: Number, default: 0 };
const pattern = [{ _id: false, no: Number, part: String, title: String, count: Number, marks: Number, attempt: Number, choice: Boolean }];
const sheet = { mode: { type: String, enum: ['question', 'total'], default: 'question' }, entries: { type: Mixed, default: {} }, submitted: { type: Boolean, default: false }, submittedAt: Date, revision };
// entries: { studentid: 'P' | 'A' | 'N' } (present, absent, elective not opted)
const Attendance = make('postexamattendanceds', { entries: { type: Mixed, default: {} }, revision }, [[perCourse, { unique: true }]]);
const File = make('postexamfileds', { kind: { type: String, enum: ['answer', 'omr', 'solution'] }, studentid: String, name: String, mime: String, size: Number, store: String, key: String, bucket: String, region: String, data: Buffer }, [[{ ...perCourse, kind: 1, studentid: 1 }]]);
const OmrKey = make('postexamomrkeyds', { section: Number, count: Number, marks: Number, answers: [String], targetpaperid: String, revision }, [[perCourse, { unique: true }]]);
const Omr = make('postexamomrds', { studentid: String, fileid: String, provider: String, model: String, seatno: String, answers: [{ _id: false, a: String, sure: Boolean }], marks: { type: Mixed, default: {} }, total: Number, status: { type: String, enum: ['Updated', 'Needs review'] }, reasons: [String], reviewedBy: String }, [[{ ...perCourse, studentid: 1 }, { unique: true }]]);
const Order = make('postexamorderds', { startdate: String, enddate: String, passpercent: { type: Number, default: 50 }, format: { type: String, enum: ['bams', 'nursing', 'bca'], default: 'bams' }, pattern, totalmarks: Number, examiners: [{ slot: Number, email: String, name: String, students: [String], letterSentAt: Date }], status: { type: String, enum: ['Open', 'Finalised'], default: 'Open' }, finalrule: Mixed, finalisedBy: String, finalisedAt: Date, revision }, [[perCourse, { unique: true }], [{ colid: 1, 'examiners.email': 1 }]]);
const Sheet = make('postexamsheetds', { orderid: String, allotid: String, slot: Number, ...sheet }, [[{ colid: 1, allotid: 1 }, { unique: true }], [{ colid: 1, orderid: 1 }]]);
const Result = make('postexamresultds', { orderid: String, studentid: String, regno: String, name: String, m1: Mixed, m2: Mixed, m3: Mixed, final: Mixed, outof: Number, result: String, note: String, rule: String }, [[{ colid: 1, orderid: 1, studentid: 1 }, { unique: true }]]);
const Recheck = make('postexamrecheckds', { orderid: String, email: String, name: String, students: [String], startdate: String, enddate: String, reason: String, ...sheet }, [[{ colid: 1, orderid: 1 }], [{ colid: 1, email: 1 }]]);
const Ufm = make('postexamufmds', { studentid: String, regno: String, name: String, remarks: String, hold: { type: Boolean, default: true } }, [[{ ...perCourse, studentid: 1 }, { unique: true }]]);
const Marksheet = make('postexammarksheetds', { studentid: String, regno: String, data: Mixed, releasedAt: Date, releasedBy: String }, [[{ colid: 1, examid: 1, studentid: 1 }, { unique: true }]]);
module.exports = { Attendance, File, OmrKey, Omr, Order, Sheet, Result, Recheck, Ufm, Marksheet };

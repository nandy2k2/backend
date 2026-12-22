// Ayurveda Practical (allocation and marks of practical examiners) and grace marks of Ayurveda Marks. Linked to a Pre Exam Ayurveda exam by examid.
const mongoose = require('mongoose'), Mixed = mongoose.Schema.Types.Mixed;
const make = (name, fields, indexes) => {
  if (mongoose.models[name]) return mongoose.models[name];
  const schema = new mongoose.Schema({ colid: { type: Number, required: true, index: true }, examid: { type: String, required: true }, ...fields, createdBy: String, updatedBy: String }, { timestamps: true, minimize: false });
  indexes.forEach(([keys, options]) => schema.index(keys, options));
  return mongoose.model(name, schema);
};
const revision = { type: Number, default: 0 }, perCourse = [{ colid: 1, examid: 1, coursecode: 1 }, { unique: true }];
// slot 1 = external examiner, slot 2 = internal examiner. method: how the two marks make the practical marks.
const PracticalOrder = make('ayurvedapracticalorderds', { coursecode: String, course: String, startdate: String, enddate: String, passpercent: { type: Number, default: 50 }, max1: Number, max2: Number, method: { type: String, enum: ['average', 'add'], default: 'average' }, examiners: [{ slot: Number, email: String, name: String, students: [String], letterSentAt: Date }], revision }, [perCourse, [{ colid: 1, 'examiners.email': 1 }]]);
const PracticalSheet = make('ayurvedapracticalsheetds', { orderid: String, allotid: String, coursecode: String, entries: { type: Mixed, default: {} }, submitted: { type: Boolean, default: false }, submittedAt: Date, revision }, [[{ colid: 1, allotid: 1 }, { unique: true }], [{ colid: 1, orderid: 1 }]]);
// applyrev moves on every grace save, so two people cannot pass the overall limit together.
const GraceRule = make('ayurvedagraceruleds', { courses: [{ _id: false, coursecode: String, course: String, max: Number }], overall: { type: Number, default: null }, revision, applyrev: { type: Number, default: 0 } }, [[{ colid: 1, examid: 1 }, { unique: true }]]);
// entries: { studentid: { grace, original, pass } }. original and pass are the marks the grace was given on.
const Grace = make('ayurvedagraceds', { coursecode: String, course: String, entries: { type: Mixed, default: {} }, revision }, [perCourse]);
module.exports = { PracticalOrder, PracticalSheet, GraceRule, Grace };

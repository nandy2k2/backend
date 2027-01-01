// Fees dashboard admin > Fees date setup: payment window and late-fine ranges per academic year, program and semester.
const mongoose = require('mongoose');

const fine = new mongoose.Schema({
  from: { type: Date, required: true },
  to: { type: Date, required: true },
  amount: { type: Number, required: true, min: 0 },
  type: { type: String, enum: ['Flat', 'Per day'], default: 'Flat' }
}, { _id: false });

const schema = new mongoose.Schema({
  colid: { type: Number, required: true },
  academicyear: { type: String, required: true },
  program: { type: String, default: '' },
  programcode: { type: String, required: true },
  semester: { type: String, required: true },
  startdate: { type: Date, required: true },
  enddate: { type: Date, required: true }, // last day to pay without a fine
  fines: { type: [fine], default: [] },
  user: String,
  name: String,
  // The last time this date was given to the unpaid entries of existing students.
  applied: { type: new mongoose.Schema({ at: Date, user: String, name: String, duedate: String, entries: Number, students: Number }, { _id: false }), default: undefined }
}, { timestamps: true });
schema.index({ colid: 1, academicyear: 1, programcode: 1, semester: 1 }, { unique: true });

module.exports = mongoose.model('feesdatesetupds', schema);

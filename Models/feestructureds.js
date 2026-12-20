// Fees dashboard admin: fee structures (fee category + fee item + amount) and where they are assigned.
// Assigning a structure writes ordinary rows in Models/fees (one per item, program, semester, category and quota),
// so fee application, student ledger and the CRM 2 lead portal keep working unchanged.
const mongoose = require('mongoose');

const item = new mongoose.Schema({
  feecategory: { type: String, required: true, trim: true }, // becomes Fees.feegroup (Tuition, Exam, Hostel ...)
  feeitem: { type: String, required: true, trim: true },     // becomes Fees.feeeitem
  amount: { type: Number, required: true, min: 0 }
}, { _id: false });

const structure = new mongoose.Schema({
  colid: { type: Number, required: true },
  name: { type: String, required: true, trim: true },
  key: { type: String, required: true },
  description: { type: String, default: '' },
  active: { type: String, enum: ['Yes', 'No'], default: 'Yes' },
  items: { type: [item], default: [] },
  user: String
}, { timestamps: true });
structure.index({ colid: 1, key: 1 }, { unique: true });

const assignment = new mongoose.Schema({
  colid: { type: Number, required: true },
  structureid: { type: mongoose.Schema.Types.ObjectId, required: true },
  structurename: String,
  academicyear: { type: String, required: true },
  institution: String,
  program: String,
  programcode: { type: String, required: true },
  semester: { type: String, required: true },
  category: { type: String, required: true },  // General / SC / ST / OBC -> Fees.feecategory and Fees.category
  quota: { type: String, required: true },     // from Quota master -> Fees.quota
  feeids: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  user: String
}, { timestamps: true });
// One structure per academic year, program, semester, category and quota.
assignment.index({ colid: 1, academicyear: 1, programcode: 1, semester: 1, category: 1, quota: 1 }, { unique: true });
assignment.index({ colid: 1, structureid: 1 });

module.exports = {
  FeeStructure: mongoose.models.feestructureds || mongoose.model('feestructureds', structure),
  FeeStructureAssignment: mongoose.models.feestructureassignds || mongoose.model('feestructureassignds', assignment)
};

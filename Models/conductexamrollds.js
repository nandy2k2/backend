const mongoose = require("mongoose");

const conductExamRollSchema = new mongoose.Schema({
  colid: { type: Number, required: true, index: true },
  uploadtypekey: {type:String},
  academicyear: { type: String, required: true, trim: true },
  regulation: { type: String, required: true, trim: true },
  exam: { type: String, required: true, trim: true },
  examcode: { type: String, required: true, trim: true },
  batch: { type: String, trim: true },
  practicalbatchid: {type:String,index:true},
  program: { type: String, trim: true },
  programcode: { type: String, required: true, trim: true },
  type: { type: String, enum: ["Major", "Minor", "IDC", "MDC", "AEC", "SEC", "VAC"], required: true },
  papertype: { type: String, enum: ["Theory", "Practical", "Lab", "Viva", ""], default: "" },
  coursetype: { type: String, trim: true },
  subjecttype: { type: String, trim: true },
  subject: { type: String, trim: true },
  semester: { type: String, required: true, trim: true },
  course: { type: String, required: true, trim: true },
  coursecode: { type: String, required: true, trim: true },
  coursemastercode: { type: String, trim: true, default: "" },
  student: { type: String, required: true, trim: true },
  regno: { type: String, required: true, trim: true },
  email: { type: String, trim: true },
  phone: { type: String, trim: true },
  section: { type: String, trim: true },
  examsection: { type: String, trim: true },
  applied: { type: String, enum: ["Yes", "No"], default: "Yes" },
  admitcardeligible: { type: String, enum: ["Yes", "No"], default: "Yes" },
  attended: { type: String, enum: ["Yes", "No"], default: "No" },
  // Set by the invigilator pages. attended "No" alone cannot tell an absent student from one who is not marked yet.
  attendedmark: { type: String, enum: ["", "Present", "Absent"], default: "" },
  attendedby: { type: String, trim: true, default: "" },
  attendedat: { type: Date },
  ufm: { type: String, enum: ["", "Flagged", "Confirmed"], default: "" },
  // Why the student was flagged. The full case with its approval is in conductexamunfairmeansds.
  ufmreason: { type: String, trim: true, default: "" },
  ufmdetails: { type: String, trim: true, default: "" },
  ufmby: { type: String, trim: true, default: "" },
  ufmat: { type: Date },
  attendance: { type: String, default: "" },
  attendancepercent: { type: Number, min: 0, max: 100 },
  eligibilityreason: { type: String, trim: true },
  eligibilityat: { type: Date },
  fees: { type: String, default: "" },
  paymentstatus: {type:String,default:"Unlinked"},
  submissionid: {type:String,default:""},
  ledgerfeeid: {type:String,default:""},
  disciplinary: { type: String, default: "" },
  noofbacklogs: { type: Number, default: 0 },
  atkt: { type: String, default: "" },
  remarks: { type: String, trim: true },
  examdate: { type: String, trim: true },
  examslot: { type: String, trim: true },
  campus: { type: String, trim: true },
  building: { type: String, trim: true },
  blockno: { type: String, trim: true },
  shortbarcode: { type: String, trim: true, uppercase: true },
  examroom: { type: String, trim: true },
  roomseat: { type: String, trim: true, uppercase: true },
  seatno: { type: String, trim: true },
  examseatno: { type: String, trim: true },
  answerbooklink: { type: String, trim: true, default: "" },
  answerbookhistory: [{oldlink:String,newlink:String,updatedby:String,updatedat:Date}],
  user: { type: String, trim: true }
}, { timestamps: true });

conductExamRollSchema.pre("save", function setExamSeatNo(next) {
  if (!this.examseatno && this._id) this.examseatno = String(this._id);
  next();
});

conductExamRollSchema.index({
  colid: 1,
  academicyear: 1,
  regulation: 1,
  examcode: 1,
  programcode: 1,
  semester: 1,
  coursecode: 1,
  regno: 1
}, { unique: true, name:'examroll_legacy_identity', partialFilterExpression:{uploadtypekey:null} });
conductExamRollSchema.index({colid:1,academicyear:1,regulation:1,examcode:1,programcode:1,semester:1,coursecode:1,regno:1,uploadtypekey:1},{unique:true,name:'examroll_type_identity',partialFilterExpression:{uploadtypekey:{$type:'string'}}});
conductExamRollSchema.index(
  { colid: 1, shortbarcode: 1 },
  { unique: true, partialFilterExpression: { shortbarcode: { $type: "string", $gt: "" } } }
);

module.exports = mongoose.model("conductexamrollds", conductExamRollSchema);

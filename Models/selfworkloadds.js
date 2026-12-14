const mongoose = require('mongoose');
const { Schema } = mongoose;
const file = new Schema({ name: String, url: String }, { _id: false });
const level = new Schema({ userid: String, name: String, email: String, title: String }, { _id: false });
const event = new Schema({
  event: String, actorid: String, actor: String, email: String, date: Date,
  text: String, decision: String, level: Number, attempt: Number,
  documents: [file], snapshot: Schema.Types.Mixed
}, { _id: false });
const course = new Schema({
  coursemapid: { type: Schema.Types.ObjectId, required: true },
  academicyear: String, regulation: String, program: String, programcode: String,
  type: String, subject: String, semester: String, course: String, coursecode: String,
  coursetype: String, modules: [String], hoursperweek: Number,
  workloadid: Schema.Types.ObjectId, publishedat: Date
});
const workflow = new Schema({
  colid: { type: Number, required: true }, name: { type: String, required: true },
  academicyear: String, programcodes: [String], active: { type: String, enum: ['Yes', 'No'], default: 'Yes' },
  levels: [level], revision: { type: Number, default: 0 }, locks: { type: Number, default: 0 }
}, { timestamps: true });
workflow.index({ colid: 1, name: 1 }, { unique: true });
const request = new Schema({
  colid: { type: Number, required: true }, facultyid: { type: Schema.Types.ObjectId, required: true },
  facultyname: String, facultyemail: String, facultydepartment: String,
  academicyear: String, regulation: String, program: String, programcode: String, semester: String,
  requestkey: { type: String, required: true }, rows: [course],
  status: { type: String, enum: ['Draft', 'Pending approval', 'Approved', 'Rejected'], default: 'Draft' },
  approvalmode: { type: String, enum: ['Workflow', 'Not required'] },
  workflowid: Schema.Types.ObjectId, workflowname: String, levels: [level],
  step: { type: Number, default: 0 }, attempt: { type: Number, default: 0 },
  revision: { type: Number, default: 0 }, currentreviewerid: String, currentreviewer: String,
  submittedat: Date, approvedat: Date, publishedat: Date, history: [event]
}, { timestamps: true, optimisticConcurrency: true });
request.index({ colid: 1, facultyid: 1, requestkey: 1 }, { unique: true });
request.index({ colid: 1, currentreviewerid: 1, status: 1 });
const publication = new Schema({
  colid: { type: Number, required: true }, facultyid: { type: Schema.Types.ObjectId, required: true },
  requestid: { type: Schema.Types.ObjectId, required: true }, rowid: String,
  academicyear: String, regulation: String, programcode: String, semester: String,
  type: String, subject: String, coursecode: String, coursetype: String,
  workloadid: { type: Schema.Types.ObjectId, required: true }, actor: String
}, { timestamps: true });
publication.index({ colid: 1, facultyid: 1, academicyear: 1, regulation: 1, programcode: 1,
  semester: 1, type: 1, subject: 1, coursecode: 1, coursetype: 1 }, { unique: true });
publication.index({ colid: 1, requestid: 1, rowid: 1 }, { unique: true });
const lock = new Schema({ colid: Number, facultyid: Schema.Types.ObjectId, version: { type: Number, default: 0 } });
lock.index({ colid: 1, facultyid: 1 }, { unique: true });
module.exports = {
  Workflow: mongoose.model('selfworkloadworkflowds', workflow),
  Request: mongoose.model('selfworkloadrequestds', request),
  Publication: mongoose.model('selfworkloadpublicationds', publication),
  Lock: mongoose.model('selfworkloadlockds', lock)
};

const mongoose = require('mongoose');
const { Schema } = mongoose;
const file = new Schema({ id: { type: Schema.Types.ObjectId, required: true }, name: String, url: String }, { _id: false });
const level = new Schema({ userid: String, name: String, email: String, title: String }, { _id: false });
const workflow = new Schema({ colid: { type: Number, required: true }, name: { type: String, required: true }, active: { type: String, enum: ['Yes','No'], default: 'No' }, levels: [level], revision: { type: Number, default: 0 }, uses: { type: Number, default: 0 } }, { timestamps: true });
workflow.index({ colid: 1 });
const event = new Schema({ action: String, actorid: String, actor: String, email: String, date: Date, attempt: Number, level: Number, decision: String, comments: String, documents: [file], snapshot: Schema.Types.Mixed }, { _id: false });
const application = new Schema({
  colid: { type: Number, required: true }, studentid: { type: Schema.Types.ObjectId, required: true }, requestkey: { type: String, required: true },
  student: String, email: String, phone: String, regno: String, institution: String, academicyear: String, program: String, programcode: String, semester: String, section: String,
  assignmentid: Schema.Types.ObjectId, buildingname: String, block: String, floor: String, roomno: String, roomtype: String, bedno: Number,
  from: String, to: String, days: Number, reason: String, details: String, destination: String, contactphone: String,
  documents: [file], parentconsent: [file], workflowid: Schema.Types.ObjectId, workflowname: String, levels: [level],
  status: { type: String, enum: ['Draft','Pending approval','Approved','Rejected','Cancelled'], default: 'Draft' }, step: { type: Number, default: 0 }, attempt: { type: Number, default: 0 }, revision: { type: Number, default: 0 },
  currentreviewerid: String, currentreviewer: String, submittedat: Date, approvedat: Date, history: [event]
}, { timestamps: true });
application.index({ colid: 1, studentid: 1, requestkey: 1 }, { unique: true });
application.index({ colid: 1, studentid: 1, from: 1, to: 1, status: 1 });
application.index({ colid: 1, currentreviewerid: 1, status: 1 });
const upload = new Schema({ colid: { type: Number, required: true }, ownerid: { type: Schema.Types.ObjectId, required: true }, requestkey: String, applicationid: Schema.Types.ObjectId, kind: { type: String, enum: ['supporting','consent','review'], required: true }, name: String, url: String, key: String, bucket: String, region: String, mimetype: String, bytes: Number }, { timestamps: true });
upload.index({ colid: 1, ownerid: 1, requestkey: 1 });
const lock = new Schema({ _id: String, version: { type: Number, default: 0 } });
module.exports = {
  Workflow: mongoose.models.hostelleaveworkflowds || mongoose.model('hostelleaveworkflowds', workflow),
  Application: mongoose.models.hostelleaveapplicationds || mongoose.model('hostelleaveapplicationds', application),
  Upload: mongoose.models.hostelleaveuploadds || mongoose.model('hostelleaveuploadds', upload),
  Lock: mongoose.models.hostelleavelockds || mongoose.model('hostelleavelockds', lock)
};

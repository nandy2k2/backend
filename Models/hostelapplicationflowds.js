const mongoose = require('mongoose');
const { Schema } = mongoose;
const level = new Schema({ userid: String, name: String, email: String, title: String }, { _id: false });
const workflow = new Schema({ colid: { type: Number, required: true }, name: { type: String, required: true }, active: { type: String, enum: ['Yes', 'No'], default: 'No' }, levels: [level], revision: { type: Number, default: 0 }, uses: { type: Number, default: 0 } }, { timestamps: true });
workflow.index({ colid: 1 });
const workflowLock = new Schema({ _id: Number, version: { type: Number, default: 0 } });
const event = new Schema({ action: String, actorid: String, actor: String, email: String, date: Date, level: Number, decision: String, comments: String }, { _id: false });
const application = new Schema({
  colid: { type: Number, required: true }, studentid: { type: Schema.Types.ObjectId, required: true }, student: String, email: String, phone: String, regno: String,
  academicyear: String, program: String, programcode: String, semester: String,
  roomid: { type: Schema.Types.ObjectId, required: true }, buildingname: String, block: String, floor: String, roomno: String, roomtype: String, comments: String,
  workflowid: Schema.Types.ObjectId, workflowname: String, levels: [level], step: { type: Number, default: 0 },
  status: { type: String, enum: ['Pending', 'Approved', 'Rejected', 'Cancelled'], default: 'Pending' },
  currentreviewerid: String, currentreviewer: String, revision: { type: Number, default: 0 },
  requestkey: { type: String, required: true }, assignmentid: Schema.Types.ObjectId, bedno: Number, approvedat: Date, history: [event]
}, { timestamps: true });
application.index({ colid: 1, studentid: 1 }, { unique: true, partialFilterExpression: { status: 'Pending' }, name: 'one_pending_hostel_application' });
application.index({ colid: 1, studentid: 1, requestkey: 1 }, { unique: true });
application.index({ colid: 1, currentreviewerid: 1, status: 1 });
module.exports = { Workflow: mongoose.models.hostelapplicationworkflowds || mongoose.model('hostelapplicationworkflowds', workflow), WorkflowLock: mongoose.models.hostelapplicationworkflowlockds || mongoose.model('hostelapplicationworkflowlockds', workflowLock), Application: mongoose.models.hostelapplicationflowds || mongoose.model('hostelapplicationflowds', application) };

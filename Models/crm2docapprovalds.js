// CRM 2 lead document approval: workflows (ordered approval steps, each with a user or role approver) and their
// assignment to academic year + program. One workflow per academic year and program code.
const mongoose = require('mongoose');
const step = new mongoose.Schema({
  order: { type: Number, required: true },
  name: { type: String, required: true, trim: true },
  approvertype: { type: String, enum: ['User', 'Role'], required: true },
  approver: { type: String, required: true, trim: true },
  approvername: { type: String, trim: true },
  days: { type: Number, min: 0, max: 365, default: 2 },
  mandatory: { type: Boolean, default: true }
});
const workflow = new mongoose.Schema({
  colid: { type: Number, required: true },
  name: { type: String, required: true, trim: true },
  namekey: { type: String, required: true },
  description: { type: String, trim: true },
  documenttypes: { type: [String], default: [] },
  steps: { type: [step], default: [] },
  status: { type: String, enum: ['Active', 'Inactive'], default: 'Active' },
  notifyapprovers: { type: Boolean, default: true },
  notifylead: { type: Boolean, default: true },
  remindoverdue: { type: Boolean, default: true },
  appurl: { type: String, default: '' },
  createdby: String, updatedby: String
}, { timestamps: true });
workflow.index({ colid: 1, namekey: 1 }, { unique: true });
const assignment = new mongoose.Schema({
  colid: { type: Number, required: true },
  workflowid: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  academicyear: { type: String, required: true, trim: true },
  program: { type: String, trim: true },
  programcode: { type: String, required: true, trim: true },
  createdby: String
}, { timestamps: true });
assignment.index({ colid: 1, academicyear: 1, programcode: 1 }, { unique: true });
module.exports = {
  Workflow: mongoose.models.crm2docapprovalworkflowds || mongoose.model('crm2docapprovalworkflowds', workflow),
  WorkflowAssignment: mongoose.models.crm2docapprovalassignds || mongoose.model('crm2docapprovalassignds', assignment)
};

// One approval request per uploaded lead document (keyed by its file url). Steps are copied from the workflow when the
// request is created, so later workflow edits do not change requests already in progress.
const requestStep = new mongoose.Schema({
  order: Number, name: String, approvertype: String, approver: String, approvername: String, days: Number, mandatory: Boolean,
  status: { type: String, enum: ['Waiting', 'Pending', 'Approved', 'Sent back', 'Skipped'], default: 'Waiting' },
  dueat: Date, actedby: String, actedbyname: String, actedat: Date, remarks: String
}, { _id: false });
const request = new mongoose.Schema({
  colid: { type: Number, required: true },
  leadid: { type: mongoose.Schema.Types.ObjectId, required: true },
  leadname: String, leademail: String, leadphone: String,
  academicyear: String, program: String, programcode: String,
  documentname: String, title: String, url: { type: String, required: true }, uploadedat: Date,
  workflowid: mongoose.Schema.Types.ObjectId, workflowname: String,
  steps: { type: [requestStep], default: [] },
  remindedon: { type: String, default: '' }, // IST date (YYYY-MM-DD) of the last overdue reminder
  remindercount: { type: Number, default: 0 },
  emaillog: { type: [new mongoose.Schema({ event: String, to: [String], status: String, error: String, at: Date }, { _id: false })], default: [] },
  currentstep: { type: Number, default: 0 },
  currentapprovertype: String, currentapprover: String, currentdue: Date,
  status: { type: String, enum: ['Pending', 'Approved', 'Sent back', 'Withdrawn'], default: 'Pending' },
  completedat: Date
}, { timestamps: true });
request.index({ colid: 1, leadid: 1, url: 1 }, { unique: true });
request.index({ colid: 1, status: 1, currentapprovertype: 1, currentapprover: 1 });
request.index({ colid: 1, 'steps.actedby': 1 });
module.exports.ApprovalRequest = mongoose.models.crm2docapprovalreqds || mongoose.model('crm2docapprovalreqds', request);

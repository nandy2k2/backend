const mongoose = require('mongoose');
const S = mongoose.Schema;
const preferences = new S({ colid: { type: Number, required: true }, role: { type: String, required: true }, fields: [{ _id: false, field: String, display: Boolean, editable: Boolean }], updatedby: String }, { timestamps: true });
preferences.index({ colid: 1, role: 1 }, { unique: true });
const requirement = new S({ colid: Number, academicyear: String, program: String, programcode: String, semester: String, document: String, required: { type: Boolean, default: true } }, { timestamps: true });
requirement.index({ colid: 1, academicyear: 1, programcode: 1, semester: 1, document: 1 }, { unique: true });
const workflow = new S({ colid: Number, role: String, academicyear: { type: String, default: '' }, program: String, programcode: { type: String, default: '' }, kind: { type: String, enum: ['Profile', 'Documents'] }, level: Number, approverid: String, approvername: String, approveremail: String, active: { type: Boolean, default: true } }, { timestamps: true });
workflow.index({ colid: 1, role: 1, academicyear: 1, programcode: 1, kind: 1, level: 1 }, { unique: true });
const asset = new S({ colid: Number, ownerid: String, requirementid: String, configid: String, bucket: String, region: String, key: String, originalname: String, mimetype: String, size: Number }, { timestamps: true });
asset.index({ colid: 1, ownerid: 1 });
const request = new S({
  colid: Number, ownerid: String, ownername: String, owneremail: String, regno: String, role: String, academicyear: String, program: String, programcode: String, semester: String,
  requestkey: String, fingerprint: String, status: { type: String, default: 'Pending' }, revision: { type: Number, default: 0 },
  changes: [{ _id: false, field: String, label: String, oldvalue: S.Types.Mixed, newvalue: S.Types.Mixed }],
  documents: [{ _id: false, requirementid: String, document: String, assetid: String }],
  tracks: [S.Types.Mixed], history: [S.Types.Mixed], appliedAt: Date
}, { timestamps: true });
request.index({ colid: 1, ownerid: 1, requestkey: 1 }, { unique: true });
request.index({ colid: 1, ownerid: 1 }, { unique: true, partialFilterExpression: { status: 'Pending' } });
const approved = new S({ colid: Number, ownerid: String, requirementid: String, document: String, assetid: String, requestid: String, academicyear: String, programcode: String, semester: String, approvedAt: Date }, { timestamps: true });
approved.index({ colid: 1, ownerid: 1, requirementid: 1 }, { unique: true });
module.exports = Object.fromEntries(Object.entries({ Preferences: preferences, Requirement: requirement, Workflow: workflow, Asset: asset, Request: request, ApprovedDocument: approved }).map(([key, schema]) => [key, mongoose.model(`enrollment${key.toLowerCase()}ds`, schema)]));

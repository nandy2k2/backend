const mongoose = require('mongoose');
// Predesigned lead forms (CRM 2 Admin Dashboard 2 > Form setup > Predesigned forms): a fixed enquiry form with name, email,
// phone, program and place. Each form has its own email. Passwords are never kept here.
const { Schema } = mongoose, need = { type: Number, required: true };
const form = new Schema({
  colid: need, key: { type: String, required: true, unique: true }, title: { type: String, required: true, trim: true }, titlekey: { type: String, required: true },
  heading: String, thanks: String, source: { type: String, required: true }, utmsource: { type: String, required: true },
  // Order of the sections on the form. Forms made before this have none and use the usual order.
  sections: { type: [String], default: undefined },
  // Programs come from Program master for this year.
  academicyear: { type: String, required: true }, colours: { type: Schema.Types.Mixed, default: null }, active: { type: Boolean, default: true },
  email: {
    on: { type: Boolean, default: true }, mailtype: { type: String, enum: ['', 'legacy', 'smtp'], default: '' }, configid: { type: String, default: '' },
    subject: String, body: String, html: String, header: { type: Boolean, default: true }, showlogin: { type: Boolean, default: true }, showcredentials: { type: Boolean, default: true },
    colours: { type: Schema.Types.Mixed, default: null }, files: [{ type: String }]
  },
  appurl: String, createdby: String, updatedby: String
}, { timestamps: true });
form.index({ colid: 1, titlekey: 1 }, { unique: true });
// Files sent with the email, such as a brochure.
const file = new Schema({ colid: need, token: { type: String, required: true, unique: true }, name: String, mime: String, size: Number, data: Buffer, createdby: String }, { timestamps: true });
// One row for every submission. result: New = a lead was created, Existing = the person was already a lead.
const entry = new Schema({
  colid: need, formid: { type: String, required: true }, leadid: String, result: { type: String, enum: ['New', 'Existing'] }, name: String, email: String, phone: String,
  academicyear: String, level: String, type: String, program: String, programcode: String, country: String, state: String, district: String, city: String, counselor: String
}, { timestamps: true });
entry.index({ colid: 1, formid: 1, createdAt: -1 });
const log = new Schema({
  colid: need, formid: { type: String, required: true }, entryid: String, leadid: String, leadname: String, programcode: String, to: String, from: String,
  status: { type: String, enum: ['Sent', 'Failed', 'Not sent'] }, error: String, attachments: [String], resentby: String
}, { timestamps: true });
log.index({ colid: 1, formid: 1, createdAt: -1 });
module.exports = { Form: mongoose.model('crm2readyform', form), File: mongoose.model('crm2readyformfile', file), Entry: mongoose.model('crm2readyformentry', entry), Log: mongoose.model('crm2readyformemaillog', log) };

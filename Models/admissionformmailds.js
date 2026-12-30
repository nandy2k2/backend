const mongoose = require('mongoose');
// Automatic emails of an admission application form: one setup for each form, and a log of every email.
// Kept apart from the form itself, because the form is read by the public application page.
const event = { _id: false, on: { type: Boolean, default: false }, subject: String, body: String, showlogin: { type: Boolean, default: false }, showcredentials: { type: Boolean, default: false }, showapply: { type: Boolean, default: false },
  // html: the message as designed in the editor; body is then its plain text. A setup saved before the editor has body only.
  html: String, header: { type: Boolean, default: true }, attachform: { type: Boolean, default: false }, attachreceipt: { type: Boolean, default: false },
  // Colours of the email (services/emailColours.js); null = the original look.
  colours: { type: mongoose.Schema.Types.Mixed, default: null } };
const setting = new mongoose.Schema({
  colid: { type: Number, required: true }, formid: { type: String, required: true },
  // Sender: 'legacy' = Email Configuration, 'smtp' = Email settings, '' = chosen automatically from Email Configuration.
  mailtype: { type: String, enum: ['', 'legacy', 'smtp'], default: '' }, configid: { type: String, default: '' },
  welcome: event, submitted: event, application: event, provisional: event, entrance: event,
  // apiurl: public address of this server, for counting opens.
  appurl: String, apiurl: String, updatedby: String
}, { timestamps: true });
setting.index({ colid: 1, formid: 1 }, { unique: true });
const log = new mongoose.Schema({
  colid: { type: Number, required: true }, formid: String, event: String, applicationid: String, applicationno: String, name: String, to: String, from: String,
  // One email of each kind for an application, however often the gateway or the page reports it.
  key: { type: String, required: true }, status: { type: String, enum: ['Sending', 'Sent', 'Failed'], default: 'Sending' }, error: String, sentAt: Date, resentby: String, attachments: [String], attachnote: String,
  // tracked: the email had the image that counts opens. Emails sent before this existed are not tracked.
  token: String, tracked: { type: Boolean, default: false }, links: { type: [String], default: undefined }, opens: { type: Number, default: 0 }, openedat: Date, lastopenedat: Date, clicks: { type: Number, default: 0 }, clickedat: Date
}, { timestamps: true });
log.index({ colid: 1, key: 1 }, { unique: true });
log.index({ colid: 1, formid: 1, createdAt: -1 });
log.index({ colid: 1, createdAt: -1 });
log.index({ token: 1 }, { sparse: true });
// Images placed in a message with the editor.
const image = new mongoose.Schema({ colid: { type: Number, required: true }, token: { type: String, required: true, unique: true }, mime: String, size: Number, name: String, data: Buffer, createdby: String }, { timestamps: true });
module.exports = { Setting: mongoose.model('admissionformmailds', setting), Log: mongoose.model('admissionformmaillogds', log), Image: mongoose.model('admissionformmailimageds', image) };

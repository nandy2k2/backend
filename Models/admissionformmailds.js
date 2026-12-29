const mongoose = require('mongoose');
// Automatic emails of an admission application form: one setup for each form, and a log of every email.
// Kept apart from the form itself, because the form is read by the public application page.
const event = { _id: false, on: { type: Boolean, default: false }, subject: String, body: String, showlogin: { type: Boolean, default: false } };
const setting = new mongoose.Schema({
  colid: { type: Number, required: true }, formid: { type: String, required: true },
  // Sender: 'legacy' = Email Configuration, 'smtp' = Email settings, '' = chosen automatically from Email Configuration.
  mailtype: { type: String, enum: ['', 'legacy', 'smtp'], default: '' }, configid: { type: String, default: '' },
  welcome: event, submitted: event, application: event, provisional: event,
  appurl: String, updatedby: String
}, { timestamps: true });
setting.index({ colid: 1, formid: 1 }, { unique: true });
const log = new mongoose.Schema({
  colid: { type: Number, required: true }, formid: String, event: String, applicationid: String, applicationno: String, name: String, to: String, from: String,
  // One email of each kind for an application, however often the gateway or the page reports it.
  key: { type: String, required: true }, status: { type: String, enum: ['Sending', 'Sent', 'Failed'], default: 'Sending' }, error: String, sentAt: Date, resentby: String
}, { timestamps: true });
log.index({ colid: 1, key: 1 }, { unique: true });
log.index({ colid: 1, formid: 1, createdAt: -1 });
module.exports = { Setting: mongoose.model('admissionformmailds', setting), Log: mongoose.model('admissionformmaillogds', log) };

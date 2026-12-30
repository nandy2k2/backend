const mongoose = require('mongoose');
// Automatic email of a CRM 2 lead form: templates, and a log of every email a form triggered. Passwords are never logged.
const templateSchema = new mongoose.Schema({
  colid: { type: Number, required: true }, name: { type: String, required: true, trim: true }, namekey: { type: String, required: true },
  subject: { type: String, required: true }, body: { type: String, required: true },
  showcredentials: { type: Boolean, default: false }, showlogin: { type: Boolean, default: false }, active: { type: Boolean, default: true },
  // Sender: 'legacy' = Email Configuration, 'smtp' = Email settings, '' = chosen automatically from Email Configuration.
  mailtype: { type: String, enum: ['', 'legacy', 'smtp'], default: '' }, configid: { type: String, default: '' },
  // Colours of the email (services/emailColours.js); null = the original look.
  colours: { type: mongoose.Schema.Types.Mixed, default: null },
  appurl: String, createdby: String, updatedby: String
}, { timestamps: true });
templateSchema.index({ colid: 1, namekey: 1 }, { unique: true });
const logSchema = new mongoose.Schema({
  colid: { type: Number, required: true }, formid: String, formtitle: String, templateid: String, templatename: String,
  leadid: String, leadname: String, to: String, from: String, status: { type: String, enum: ['Sent', 'Failed', 'Not sent'] }, error: String, resentby: String
}, { timestamps: true });
logSchema.index({ colid: 1, createdAt: -1 });
logSchema.index({ colid: 1, formid: 1, leadid: 1, createdAt: -1 });
module.exports = {
  Template: mongoose.models.crm2leadformtemplate || mongoose.model('crm2leadformtemplate', templateSchema),
  EmailLog: mongoose.models.crm2leadformemaillog || mongoose.model('crm2leadformemaillog', logSchema)
};

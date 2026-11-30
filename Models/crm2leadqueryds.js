const mongoose = require('mongoose');
const message = new mongoose.Schema({ sender: { type: String, enum: ['Lead', 'Counsellor'], required: true }, name: String, email: String, body: String, attachments: [{ name: String, url: String }], requestid: String, sentat: { type: Date, default: Date.now } });
const schema = new mongoose.Schema({ colid: { type: Number, required: true }, lead: { type: mongoose.Schema.Types.ObjectId, required: true }, leadname: String, leademail: String, counsellorname: String, counselloremail: String, subject: { type: String, required: true }, requestid: String, unreadStaff: { type: Boolean, default: true }, unreadLead: { type: Boolean, default: false }, messages: [message] }, { timestamps: true });
message.add({ readLead: { type: Boolean, default: false } });
schema.add({ status: { type: String, enum: ['Open', 'Pending', 'Closed'], default: 'Open' } });
schema.index({ colid: 1, counselloremail: 1, updatedAt: -1 });
schema.index({ colid: 1, lead: 1, updatedAt: -1 });
schema.index({ colid: 1, lead: 1, requestid: 1 }, { unique: true });
module.exports = mongoose.models.crm2leadqueryds || mongoose.model('crm2leadqueryds', schema);

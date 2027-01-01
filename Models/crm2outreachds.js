// CRM 2 Admin Dashboard 2 > Campaigns: groups of leads, email / WhatsApp campaigns, and one record for every message sent.
// Emails written to one lead from the lead details screen are kept in the same place, so opens are counted in one way.
const mongoose = require('mongoose');
const { Schema } = mongoose, T = String, colid = { type: Number, required: true }, by = { createdby: T, createdbyname: T, updatedby: T };
const m = (n, s) => mongoose.models[n] || mongoose.model(n, s);
const rule = { _id: false, field: T, op: T, values: { type: [T], default: [] } };
// Live: people are found again each time from the filters. Fixed: the people chosen when the group was saved.
const group = new Schema({ colid, name: { type: T, required: true }, namekey: { type: T, required: true }, note: T, kind: { type: T, enum: ['Live', 'Fixed'], default: 'Live' }, rules: { type: [rule], default: [] }, leadids: { type: [T], default: [] }, without: { type: [T], default: [] }, ...by }, { timestamps: true });
group.index({ colid: 1, namekey: 1 }, { unique: true });
const email = { _id: false, subject: T, body: T, html: T, header: { type: Boolean, default: true }, showlogin: Boolean, showapply: Boolean, formid: T, colours: { type: Schema.Types.Mixed, default: null }, files: { type: [T], default: [] }, mailtype: { type: T, enum: ['', 'legacy', 'smtp'], default: '' }, configid: { type: T, default: '' } };
const whatsapp = { _id: false, configid: T, templateid: T, template: T, language: { type: T, default: 'en' }, values: { type: [T], default: [] }, headertype: T, headervalue: T };
const campaign = new Schema({
  colid, name: { type: T, required: true }, namekey: { type: T, required: true }, channel: { type: T, enum: ['Email', 'WhatsApp'], required: true }, goal: T,
  audience: { _id: false, type: { type: T, enum: ['group', 'rules', 'leads', 'repeat', 'campaigns'] }, groupid: T, rules: { type: [rule], default: undefined }, leadids: { type: [T], default: undefined }, parentid: T, condition: T, days: Number, title: T,
    // One box of a screen, such as one program, or those who never opened. All parts must match.
    parts: { type: [{ _id: false, kind: T, value: T }], default: undefined } },
  rootid: T, email, whatsapp, cost: { type: Number, default: 0, min: 0 },
  status: { type: T, enum: ['Draft', 'Scheduled', 'Preparing', 'Sending', 'Paused', 'Done'], default: 'Draft' }, reason: T, scheduledat: Date, startedat: Date, finishedat: Date,
  // Only one server process sends a campaign at a time.
  lease: Date, worker: T, appurl: T, apiurl: T, ...by
}, { timestamps: true });
campaign.index({ colid: 1, namekey: 1 }, { unique: true }); campaign.index({ status: 1, scheduledat: 1 }); campaign.index({ colid: 1, createdAt: -1 });
const delivery = new Schema({
  colid, kind: { type: T, enum: ['Campaign', 'Lead'], default: 'Campaign' }, campaignid: T, channel: T, key: T, leadid: T, name: T, to: T, phone: T, source: T, program: T, programcode: T,
  // Unknown: the connection broke while sending, so it may or may not have arrived. It is never sent again by itself.
  status: { type: T, enum: ['Pending', 'Sending', 'Sent', 'Failed', 'Skipped', 'Unknown'], default: 'Pending' }, error: T, sentAt: Date, from: T, sentby: T, sentbyname: T,
  subject: T, content: { type: T, select: false }, files: { type: [T], default: undefined }, requestid: T,
  token: T, tracked: { type: Boolean, default: false }, links: { type: [T], default: undefined }, hits: { type: [Number], default: undefined }, opens: { type: Number, default: 0 }, openedat: Date, lastopenedat: Date, clicks: { type: Number, default: 0 }, clickedat: Date,
  messageid: T, deliveredat: Date
}, { timestamps: true });
delivery.index({ campaignid: 1, key: 1 }, { unique: true, partialFilterExpression: { campaignid: { $type: 'string' } } });
delivery.index({ colid: 1, requestid: 1 }, { unique: true, partialFilterExpression: { requestid: { $type: 'string' } } });
delivery.index({ token: 1 }, { sparse: true }); delivery.index({ messageid: 1 }, { sparse: true }); delivery.index({ colid: 1, leadid: 1, createdAt: -1 }); delivery.index({ campaignid: 1, status: 1 }); delivery.index({ colid: 1, kind: 1, sentAt: -1 });
// People who asked not to get campaigns.
const stop = new Schema({ colid, channel: { type: T, enum: ['Email', 'WhatsApp'], required: true }, key: { type: T, required: true }, name: T, via: { type: T, enum: ['Link', 'Staff'] }, ...by }, { timestamps: true });
stop.index({ colid: 1, channel: 1, key: 1 }, { unique: true });
module.exports = { Group: m('crm2outreachgroup', group), Campaign: m('crm2outreachcampaign', campaign), Delivery: m('crm2outreachdelivery', delivery), Stop: m('crm2outreachstop', stop) };

// Vehicle requisitions (kind vehicle) and classroom or meeting room bookings (kind room), their approval levels, and a
// short lock that stops two people from taking the same vehicle or room at the same moment.
// startat and endat are India time as text, YYYY-MM-DDTHH:mm, so they can be compared directly. endat is not included.
const mongoose = require('mongoose'), text = { type: String, trim: true, default: '' }, person = { _id: false, name: text, email: text };
const request = new mongoose.Schema({
  colid: { type: Number, required: true, index: true }, kind: { type: String, enum: ['vehicle', 'room'], required: true }, requestno: text,
  resourcetype: text, resourceid: { type: String, required: true }, resourcename: text, resourcenote: text, capacity: { type: Number, default: 0 },
  wholeday: { type: Boolean, default: false }, startat: { type: String, required: true }, endat: { type: String, required: true },
  reason: { type: String, trim: true, required: true }, participants: { type: Number, default: 1 }, specialrequests: text, remarks: text, phone: text,
  pickup: text, destination: text, triptype: text, driverid: text, drivername: text, driverphone: text,
  requestername: text, requesteremail: { type: String, trim: true, lowercase: true, required: true }, department: text,
  status: { type: String, enum: ['Pending', 'Approved', 'Rejected', 'Cancelled'], default: 'Pending' }, step: { type: Number, default: 0 },
  steps: [{ _id: false, level: Number, approvers: [person], status: { type: String, default: 'Pending' }, byname: text, byemail: text, at: Date, remarks: text }],
  closedby: text, closedat: Date, closeremarks: text,
  // Set when Transport dashboard gave this vehicle to an event; it is changed only there.
  eventid: text, eventname: text, allocationid: text
}, { timestamps: true });
request.index({ colid: 1, kind: 1, resourceid: 1, startat: 1 }); request.index({ colid: 1, kind: 1, requesteremail: 1 }); request.index({ colid: 1, kind: 1, status: 1 });
const level = new mongoose.Schema({ colid: { type: Number, required: true, index: true }, kind: { type: String, enum: ['vehicle', 'room'], required: true }, applies: { type: String, default: 'All' }, level: { type: Number, required: true, min: 1, max: 10 }, approvername: text, approveremail: { type: String, trim: true, lowercase: true, required: true }, active: { type: String, enum: ['Yes', 'No'], default: 'Yes' }, user: text }, { timestamps: true });
level.index({ colid: 1, kind: 1, applies: 1, level: 1, approveremail: 1 }, { unique: true });
const lock = new mongoose.Schema({ _id: String, owner: String, until: Date }), counter = new mongoose.Schema({ _id: String, n: { type: Number, default: 0 } });
const model = (n, s) => mongoose.models[n] || mongoose.model(n, s);
module.exports = { Request: model('bookingrequestds', request), Level: model('bookingworkflowds', level), Lock: model('bookinglockds', lock), Counter: model('bookingcounterds', counter) };

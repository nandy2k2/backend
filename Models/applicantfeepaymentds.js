// Application fee, provisional admission fee and entrance test fee paid online by an applicant (Smart admission form).
// Waiting -> Paid (gateway confirmed) -> posted on the application. Review = money received that could not be posted. Closed = handled by staff.
const mongoose = require('mongoose');
const attempt = new mongoose.Schema({ gateway: String, ref: String, merchanttxnno: String, configid: String, sessionid: String, environment: String, at: Date }, { _id: false });
const schema = new mongoose.Schema({
  colid: { type: Number, required: true }, applicationid: { type: String, required: true }, applicationno: String, regno: String, // regno: filled when the applicant is enrolled
  student: String, email: String, phone: String, academicyear: String, program: String, programcode: String,
  kind: { type: String, enum: ['Application', 'Provisional', 'Entrance'], required: true }, amount: { type: Number, required: true },
  status: { type: String, enum: ['Waiting', 'Paid', 'Review', 'Closed'], default: 'Waiting' }, posted: { type: Boolean, default: false },
  attempts: { type: [attempt], default: [] }, starting: Date, checkedAt: Date,
  gateway: String, gatewayref: String, paidref: String, paidamount: Number, paidAt: Date, problem: String, note: String, closedby: String
}, { timestamps: true });
schema.index({ colid: 1, kind: 1, createdAt: -1 });
schema.index({ colid: 1, applicationid: 1, kind: 1 });
// One open payment for each application, fee and amount, so two clicks share it.
schema.index({ colid: 1, applicationid: 1, kind: 1, amount: 1 }, { unique: true, partialFilterExpression: { status: 'Waiting' }, name: 'one_open_payment' });
module.exports = mongoose.models.applicantfeepaymentds || mongoose.model('applicantfeepaymentds', schema);

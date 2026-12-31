// Salary freeze and adjustment: the months that are frozen, reversals of paid salary, and wrong password attempts.
const mongoose = require('mongoose');
const { Schema } = mongoose, colid = { type: Number, required: true }, model = (name, s) => mongoose.models[name] || mongoose.model(name, s);
const freeze = new Schema({ colid, period: { type: String, required: true }, status: { type: String, enum: ['Frozen', 'Open'], default: 'Frozen' }, employees: Number, gross: Number, deductions: Number, net: Number, note: String, user: String, name: String, at: Date, openedby: String, openedat: Date, reason: String }, { timestamps: true });
freeze.index({ colid: 1, period: 1 }, { unique: true });
// The amount in force is always read from the deduction in the target month, so a change made in Process salary is respected.
const reversal = new Schema({ colid, empid: { type: String, required: true }, employee: String, slipid: Schema.Types.ObjectId, period: String, sourceitem: String, toperiod: { type: String, required: true }, item: { type: String, required: true }, reason: String, user: String, name: String }, { timestamps: true });
reversal.index({ colid: 1, empid: 1, toperiod: 1, item: 1 }, { unique: true });
const attempt = new Schema({ colid, user: { type: String, required: true }, wrong: { type: Number, default: 0 }, last: Date });
attempt.index({ colid: 1, user: 1 }, { unique: true });
module.exports = { Freeze: model('payrollfreeze2ds', freeze), Reversal: model('payrollreversal2ds', reversal), Attempt: model('payrollfreezetry2ds', attempt) };

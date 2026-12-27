// Menu Master > Fees type master and Fees entry. Separate from every other fee structure in the software.
const mongoose = require('mongoose'), { Schema } = mongoose, R = { type: String, trim: true, required: true };
const make = (name, fields) => { const s = new Schema({ colid: { type: Number, required: true }, ...fields, uniquekey: R, user: String, username: String }, { timestamps: true }); s.index({ colid: 1, uniquekey: 1 }, { unique: true }); return mongoose.models[name] || mongoose.model(name, s); };
const FeeHead = make('menufeeheadds', { feeshead: R, feetype: { type: String, enum: ['Regular', 'Optional', 'Income'], required: true }, applies: { type: String, enum: ['Male', 'Female', 'Both'], required: true } });
// One record for each academic year, program and quota. amounts[0] is the fee of semesters[0].
const FeeEntry = make('menufeeentryds', { academicyear: R, program: { type: String, trim: true }, programcode: R, quota: { type: String, enum: ['Regular', 'Management', 'Vacant'], required: true }, semesters: [String], rows: [{ _id: false, headid: R, amounts: [Number] }], rev: { type: Number, default: 1 } });
module.exports = { FeeHead, FeeEntry };

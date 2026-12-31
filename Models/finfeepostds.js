const mongoose = require('mongoose');
// How much of each student fee is already in the finance ledger (amounts in paise), and every posting that did it.
const state = new mongoose.Schema({ colid: { type: Number, required: true }, ledgerid: { type: String, required: true }, charged: { type: Number, default: 0 }, concession: { type: Number, default: 0 }, paid: { type: Number, default: 0 }, refunded: { type: Number, default: 0 }, acc: Object, bank: String, feecategory: String, feeitem: String, program: String, programcode: String }, { timestamps: true });
state.index({ colid: 1, ledgerid: 1 }, { unique: true });
const batch = new mongoose.Schema({ colid: { type: Number, required: true }, run: { type: String, required: true }, source: String, from: String, to: String, date: String, field: String, voucherid: String, voucherno: String, vouchertype: String, amount: Number, actor: String, undone: { type: Boolean, default: false }, undoneby: String, items: [{ _id: false, ledgerid: String, prev: Number, next: Number, prevbank: String }] }, { timestamps: true });
batch.index({ colid: 1, createdAt: -1 }); batch.index({ colid: 1, run: 1 });
module.exports = { State: mongoose.models.finfeestateds || mongoose.model('finfeestateds', state), Batch: mongoose.models.finfeebatchds || mongoose.model('finfeebatchds', batch) };

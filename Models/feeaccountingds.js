const mongoose = require('mongoose');
const S = mongoose.Schema;
const mapping = new S({
  colid: { type: Number, required: true }, feecategory: { type: String, default: '' }, feeitem: { type: String, default: '' },
  receivableAccount: { type: String, required: true }, incomeAccount: { type: String, required: true },
  collectionAccount: { type: String, required: true }, concessionAccount: { type: String, required: true },
  refundAccount: String, costcenter: String, enabled: { type: Boolean, default: false },
  user: String, name: String
}, { timestamps: true });
mapping.index({ colid: 1, feecategory: 1, feeitem: 1 }, { unique: true });
const state = new S({
  colid: { type: Number, required: true }, ledgerid: { type: String, required: true },
  revision: { type: Number, default: 0 }, targets: { type: Array, default: [] },
  snapshot: S.Types.Mixed, state: String, error: String, mappingid: String,
  regno: String, student: String, feeitem: String, academicyear: String, feecategory: String,
  debitTotal: Number, creditTotal: Number
}, { timestamps: true });
state.index({ colid: 1, ledgerid: 1 }, { unique: true });
const posting = new S({
  colid: { type: Number, required: true }, ledgerid: { type: String, required: true }, revision: Number,
  state: String, error: String, regno: String, student: String, feeitem: String, feecategory: String, academicyear: String,
  transactionref: String, entries: Array, snapshot: S.Types.Mixed, actor: String,
  debitTotal: Number, creditTotal: Number
}, { timestamps: true });
posting.index({ colid: 1, ledgerid: 1, revision: 1 }, { unique: true });
const failure = new S({
  colid: Number, ledgerid: String, fingerprint: String, state: String, error: String,
  regno: String, student: String, feeitem: String, feecategory: String, academicyear: String,
  snapshot: S.Types.Mixed, attempts: Number, resolvedAt: Date
}, { timestamps: true });
failure.index({ colid: 1, ledgerid: 1, fingerprint: 1 }, { unique: true });
module.exports = {
  Mapping: mongoose.model('feeaccountingmappingds', mapping),
  State: mongoose.model('feeaccountingstateds', state),
  Posting: mongoose.model('feeaccountingpostingds', posting),
  Failure: mongoose.model('feeaccountingfailureds', failure)
};

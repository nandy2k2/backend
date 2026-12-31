const mongoose = require("mongoose");

const ChequeFeesPaymentSchema = new mongoose.Schema({
  colid: { type: Number, required: true, index: true },
  source: { type: String, trim: true, default: "Counter Fee" },
  ledgerid: { type: String, required: true, index: true },
  transactionid: { type: String, trim: true },
  originaldate: { type: Date },
  chequerealizeddate: { type: Date },
  referenceNumber: { type: String, trim: true },
  chequenumber: { type: String, trim: true },
  paydetails: { type: String, trim: true },
  remarks: { type: String, trim: true },
  status: { type: String, trim: true, default: "Pending" },
  academicyear: String,
  admissionyear: String,
  regulation: String,
  program: String,
  programcode: String,
  semester: String,
  section: String,
  major: String,
  minor: String,
  student: String,
  regno: String,
  email: String,
  phone: String,
  address: String,
  feegroup: String,
  feeitem: String,
  feecategory: String,
  feetype: String,
  feebook: String,
  cashbook: String,
  amount: Number,
  previouspaid: Number,
  previousbalance: Number,
  chequeamount: Number,
  newpaid: Number,
  newbalance: Number,
  collectedby: String,
  collectedbyname: String,
  realizedby: String,
  realizedbyname: String,
  // Used by Fees dashboard admin > Cheque reconciliation. Bank and cheque date are read from paydetails when a screen does not send them.
  bankname: { type: String, trim: true },
  chequedate: Date,
  depositdate: Date,
  depositbank: { type: String, trim: true },
  depositref: { type: String, trim: true },
  depositedbyname: String,
  closedreason: String,
  closeddate: Date,
  realisedvia: String,
  bankreference: String,
  statementnote: String,
  feereceiptid: String,
  creditamount: Number,
  // A miscellaneous fee has no ledger entry yet: it is made, with this ledgerid, when the cheque is realised.
  newledger: Boolean,
  // Collected in Advanced fee collection: the accounting entries are made when the cheque is realised.
  accounts: Boolean,
  misctype: String,
  noofitems: Number,
  unitamount: Number,
  chequehistory: [{ _id: false, action: String, by: String, byname: String, remarks: String, at: Date }]
}, { timestamps: true });

const said = (details, label) => (new RegExp(`(?:^|;)\\s*${label}:\\s*([^;]+)`, "i").exec(String(details || "")) || [])[1]?.trim() || "";
function dateIn(value) {
  const s = String(value || "").trim(), a = /^(\d{4})-(\d{2})-(\d{2})/.exec(s), b = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  const d = a ? new Date(`${a[1]}-${a[2]}-${a[3]}`) : b ? new Date(`${b[3]}-${b[2].padStart(2, "0")}-${b[1].padStart(2, "0")}`) : null;
  return d && !Number.isNaN(+d) ? d : undefined;
}
ChequeFeesPaymentSchema.statics.bankOf = row => row.bankname || said(row.paydetails, "(?:Bank name|Bank)");
ChequeFeesPaymentSchema.statics.chequeDateOf = row => row.chequedate || dateIn(said(row.paydetails, "Cheque date"));
ChequeFeesPaymentSchema.pre("validate", function fillCheque() {
  if (!this.isNew) return;
  if (!this.bankname) this.bankname = said(this.paydetails, "(?:Bank name|Bank)") || undefined;
  if (!this.chequedate) this.chequedate = dateIn(said(this.paydetails, "Cheque date"));
});

ChequeFeesPaymentSchema.index({ colid: 1, status: 1 });
ChequeFeesPaymentSchema.index({ colid: 1, originaldate: 1 });
ChequeFeesPaymentSchema.index({ colid: 1, chequerealizeddate: 1 });
ChequeFeesPaymentSchema.index({ colid: 1, regno: 1 });
ChequeFeesPaymentSchema.index({ colid: 1, transactionid: 1 });

module.exports = mongoose.model("chequefeespaymentds", ChequeFeesPaymentSchema);

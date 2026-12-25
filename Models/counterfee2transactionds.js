const mongoose = require("mongoose");

const CounterFee2ItemSchema = new mongoose.Schema({
  ledgerid: String,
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
  noofitems: { type: Number, default: 1 },
  unitamount: Number,
  amount: Number,
  previouspaid: Number,
  previousbalance: Number,
  paidamount: Number,
  newpaid: Number,
  newbalance: Number
}, { _id: false });

const CounterFee2TransactionSchema = new mongoose.Schema({
  colid: { type: Number, required: true },
  transactionid: { type: String, required: true, unique: true },
  // The number printed on the receipt when a format is set in Fees receipt settings; otherwise the transaction ID is printed.
  receiptno: String,
  // Set on miscellaneous fee receipts (Student / Non student) and on receipts made when a post-dated cheque is realised.
  misctype: String,
  pdcid: String,
  paiddate: Date,
  referenceNumber: String,
  chequenumber: String,
  paymode: String,
  paydetails: String,
  remarks: String,
  transactionremarks: String,
  collectedby: String,
  collectedbyname: String,
  totalpaid: Number,
  cancelled: { type: Boolean, default: false },
  cancelreason: String,
  cancelnote: String,
  cancelledby: String,
  cancelledat: Date,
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
  items: [CounterFee2ItemSchema]
}, { timestamps: true });

CounterFee2TransactionSchema.index({ colid: 1, transactionid: 1 });
CounterFee2TransactionSchema.index({ colid: 1, paiddate: 1 });
CounterFee2TransactionSchema.index({ colid: 1, regno: 1 });
CounterFee2TransactionSchema.index({ colid: 1, receiptno: 1 });
CounterFee2TransactionSchema.pre("save", async function setReceiptNumber() {
  if (this.isNew && !this.receiptno) this.receiptno = await require("../services/feeReceiptSettings").nextNumber(this) || undefined;
});

module.exports = mongoose.model("CounterFee2Transactionds", CounterFee2TransactionSchema);

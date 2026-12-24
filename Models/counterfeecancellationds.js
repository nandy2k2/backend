const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  colid: {type: Number, required: true},
  receiptid: {type: mongoose.Schema.Types.ObjectId, required: true},
  transactionid: String, receiptno: String,
  cancelreason: {type: String, required: true},
  cancelnote: String,
  cancelledby: String,
  cancelledat: Date,
  totalpaid: Number,
  items: [mongoose.Schema.Types.Mixed]
}, {timestamps: true});
schema.index({colid: 1, receiptid: 1}, {unique: true});
module.exports = mongoose.model('CounterFeeCancellationds', schema);

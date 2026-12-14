const mongoose = require('mongoose'),
  {
    Schema
  } = mongoose;
const file = new Schema({
  name: String,
  url: String
}, {
  _id: false
});
const level = new Schema({
  userid: String,
  name: String,
  email: String,
  title: String,
  stage: String
}, {
  _id: false
});
const event = new Schema({
  event: String,
  actorid: String,
  actor: String,
  email: String,
  date: Date,
  text: String,
  decision: String,
  stage: String,
  level: Number,
  attempt: Number,
  documents: [file],
  snapshot: Schema.Types.Mixed
}, {
  _id: false
});
const workflow = new Schema({
  colid: Number,
  name: {
    type: String,
    required: true
  },
  roles: [String],
  institution: String,
  department: String,
  active: {
    type: String,
    enum: ['Yes', 'No'],
    default: 'Yes'
  },
  levels: [level],
  revision: {
    type: Number,
    default: 0
  },
  locks: {
    type: Number,
    default: 0
  }
}, {
  timestamps: true
});
workflow.index({
  colid: 1,
  name: 1
}, {
  unique: true
});
const request = new Schema({
  colid: {
    type: Number,
    required: true
  },
  employeeid: {
    type: Schema.Types.ObjectId,
    required: true
  },
  employee: String,
  employeeemail: String,
  empid: String,
  role: String,
  institution: String,
  department: String,
  designation: String,
  joiningdate: Date,
  resignationdate: String,
  lastworkingdate: String,
  proposedresignationdate: String,
  proposedlastworkingdate: String,
  comments: String,
  documents: [file],
  status: {
    type: String,
    enum: ['Pending', 'Approved', 'Rejected'],
    default: 'Pending'
  },
  stage: {
    type: String,
    enum: ['Manager', 'Workflow', 'Completed'],
    default: 'Manager'
  },
  open: {
    type: Boolean,
    default: true
  },
  requestkey: String,
  workflowid: Schema.Types.ObjectId,
  workflowname: String,
  levels: [level],
  step: {
    type: Number,
    default: 0
  },
  attempt: {
    type: Number,
    default: 0
  },
  revision: {
    type: Number,
    default: 0
  },
  currentreviewerid: String,
  currentreviewer: String,
  submittedat: Date,
  approvedat: Date,
  history: [event]
}, {
  timestamps: true,
  optimisticConcurrency: true
});
request.index({
  colid: 1,
  employeeid: 1,
  requestkey: 1
}, {
  unique: true
});
request.index({
  colid: 1,
  employeeid: 1,
  open: 1
}, {
  unique: true,
  partialFilterExpression: {
    open: true
  }
});
request.index({
  colid: 1,
  currentreviewerid: 1,
  status: 1
});
const settlement = new Schema({
  colid: Number,
  resignationid: {
    type: Schema.Types.ObjectId,
    required: true
  },
  employeeid: Schema.Types.ObjectId,
  status: {
    type: String,
    default: 'Pending'
  },
  salaryfrom: String,
  revision: {
    type: Number,
    default: 0
  },
  history: [event]
}, {
  timestamps: true,
  optimisticConcurrency: true
});
settlement.index({
  colid: 1,
  resignationid: 1
}, {
  unique: true
});
const posting = new Schema({
  colid: Number,
  resignationid: Schema.Types.ObjectId,
  employeeid: Schema.Types.ObjectId,
  kind: String,
  sourcekey: String,
  from: String,
  to: String,
  expenseid: Schema.Types.ObjectId,
  ledgerids: [Schema.Types.ObjectId],
  offsetids: [String],
  amount: Number,
  snapshot: Schema.Types.Mixed,
  actor: String
}, {
  timestamps: true
});
posting.index({
  colid: 1,
  employeeid: 1,
  kind: 1,
  sourcekey: 1
}, {
  unique: true
});
const allocation = new Schema({
  colid: Number,
  ledgerid: Schema.Types.ObjectId,
  resignationid: Schema.Types.ObjectId,
  postingid: Schema.Types.ObjectId
}, {
  timestamps: true
});
allocation.index({
  colid: 1,
  ledgerid: 1
}, {
  unique: true
});
const payment = new Schema({
  colid: Number,
  resignationid: Schema.Types.ObjectId,
  employeeid: Schema.Types.ObjectId,
  requestkey: String,
  payloadhash: String,
  amount: Number,
  mode: String,
  reference: String,
  paymentdate: String,
  bank: String,
  denominations: [{
    denomination: Number,
    notes: Number,
    amount: Number
  }],
  ledgerid: Schema.Types.ObjectId,
  balancebefore: Number,
  balanceafter: Number,
  actor: String,
  comments: String
}, {
  timestamps: true
});
payment.index({
  colid: 1,
  resignationid: 1,
  requestkey: 1
}, {
  unique: true
});
const lock = new Schema({
  colid: Number,
  employeeid: Schema.Types.ObjectId,
  version: {
    type: Number,
    default: 0
  }
});
lock.index({
  colid: 1,
  employeeid: 1
}, {
  unique: true
});
module.exports = {
  Workflow: mongoose.model('hrresignationworkflowds', workflow),
  Request: mongoose.model('hrresignationrequestds', request),
  Settlement: mongoose.model('hrresignationsettlementds', settlement),
  Posting: mongoose.model('hrresignationpostingds', posting),
  Allocation: mongoose.model('hrresignationallocationds', allocation),
  Payment: mongoose.model('hrresignationpaymentds', payment),
  Lock: mongoose.model('hrresignationlockds', lock)
};

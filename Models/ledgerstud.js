const mongoose=require('mongoose');

const ledgerstudschema = new mongoose.Schema({
    name: {
        type: String,
        required: [true,'Please enter name']
    },
    user: {
        type: String,
        required: [true,'Please enter user'],
        unique: false
    },
    feegroup: {
        type: String,
        required: [true,'Please enter feegroup'],
        unique: false
    },
    regno: {
        type: String,
        required: [true,'Please enter regno'],
        unique: false
    },
    student: {
        type: String,
        required: [true,'Please enter student'],
        unique: false
    },
    feeitem: {
        type: String,
        required: [true,'Please enter feeitem'],
        unique: false
    },
    amount: {
        type: Number
    },
     paid: {
        type: Number
    },
     concession: {
        type: Number
    },
     balance: {
        type: Number
    },
    scholarshiprevision: { type: Number },
    libraryfinekey: { type: String },
     Latefinedue: {
        type: Number
    },
     Latefinepaid: {
        type: Number
    },
    refundable: {
        type: String,
        default: "No"
    },
    refundamount: {
        type: Number,
        default: 0
    },
    refunddate: {
        type: Date
    },
    refundedamount: {
        type: Number,
        default: 0
    },
    refundmode: {
        type: String
    },
    refundrefno: {
        type: String
    },
    refundcomments: {
        type: String
    },
    refundaccount: String,
    refundbankname: String,
    refundchequeno: String,
    refundchequedate: Date,
    refundlastamount: Number,
    feeRefundSyncedPaise: { type: Number, default: 0 },
    refundMetadataBaseline: mongoose.Schema.Types.Mixed,
    refundpaymenthistory: [{
        _id: false,
        action: String,
        reversesPaymentId: String,
        reason: String,
        paymentid: String,
        requestid: String,
        requestno: String,
        amount: Number,
        date: Date,
        mode: String,
        reference: String,
        account: String,
        bankname: String,
        chequeno: String,
        chequedate: Date,
        remarks: String,
        recordedby: String,
        recordedname: String,
        recordedAt: Date
    }],
     cash: {
        type: Number
    },
     upi: {
        type: Number
    },
     cheque: {
        type: Number
    },
     card: {
        type: Number
    },
     pg: {
        type: Number
    },
     neft: {
        type: Number
    },
    doclink: {
        type: String
    },
    careofname: String,
    careofemail: String,
    reference: String,
    documentlink: String,
    feebook: {
        type: String
    },
    feecounter: {
        type: String
    },
    paymode: {
        type: String
    },
    paydetails: {
        type: String
    },
    feecategory: {
        type: String
    },
    feetype: {
        type: String
    },
    semester: {
        type: String
    },
     cashbook: {
        type: String
    },
     institution: {
        type: String
    },
    type: {
        type: String
    },
    installment: {
        type: String
    },
    comments: {
        type: String
    },
    academicyear: {
        type: String,
        required: [true,'Please enter academic year'],
        unique: false
    },
    colid: {
        type: Number,
        required: [true,'Please enter colid']
    },
    classdate: {
        type: Date,
        required: [true,'Please enter paymentdate'],
        unique: false
    },
    duedate: {
        type: Date
    },
    paiddate: {
        type: Date
    },
    status: {
        type: String,
        required: [true,'Please enter status'],
        unique: false
    },
    approvalhistory: {
        type: Array,
        default: []
    },
      programcode: {
        type: String,
    },
    program: {
        type: String,
    },
    regulation: {
        type: String,
    },
    major: {
        type: String,
    },
    minor: {
        type: String,
    },
    feeid: {
        type: String,
    },
    // Set on library fines, so that a librarian sees the fines of the own library.
    libraryid: String,
    libraryname: String,
    feetransferid: String,
    feetransferretired: {type:Boolean,default:false},
    // Set when the student moved to another program: this fee is closed and its money cannot be refunded or reversed again.
    programtransferid: String,
    programtransfercarried: Number,
    // Set when the exam form of this fee was deleted and its money went to the credit ledger. programtransferid is set too, because it marks a closed fee everywhere.
    examformarchiveid: String,
    admissionyear: {
       type: String,
    },
    // Set for fees paid by CRM 2 leads before enrollment (regno is the lead email until the student is created).
    email: { type: String },
    phone: { type: String },
    crmleadid: { type: String }
})
//

// Compound indexes for reporting performance
ledgerstudschema.index({ colid: 1, academicyear: 1 });
ledgerstudschema.index({ colid: 1, programcode: 1 });
ledgerstudschema.index({ colid: 1, classdate: 1 });
ledgerstudschema.index({ colid: 1, regno: 1 });
ledgerstudschema.index({ colid: 1, libraryfinekey: 1 }, { unique: true, partialFilterExpression: { libraryfinekey: { $type: 'string' } } });


ledgerstudschema.post('save',async function(doc){
  try{await require('../services/examRollPayments').ledgerChanged(doc);}
  catch(error){console.error('Examroll payment sync failed; reconciliation required',doc._id,error.message);}
});
ledgerstudschema.post('findOneAndUpdate',async function(doc){
  if(!doc)return;
  const latest=await this.model.findById(doc._id).lean();
  try{await require('../services/examRollPayments').ledgerChanged(latest);}
  catch(error){console.error('Examroll payment sync failed; reconciliation required',doc._id,error.message);}
});
const Ledgerstud=mongoose.model('Ledgerstud',ledgerstudschema);

module.exports=Ledgerstud;

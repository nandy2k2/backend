const mongoose=require('mongoose');
const options={timestamps:true};
const level=new mongoose.Schema({title:String,kind:{type:String,enum:['Users','Role']},emails:[String],role:String},{_id:false});
const book=new mongoose.Schema({colid:{type:Number,required:true},feebookid:{type:String,required:true},feebook:String,shortname:{type:String,required:true},fullname:{type:String,required:true},active:{type:Boolean,default:true}},options);
book.index({colid:1,feebookid:1},{unique:true});
const workflow=new mongoose.Schema({colid:{type:Number,required:true},name:{type:String,required:true},academicyear:{type:String,default:''},programcode:{type:String,default:''},institution:{type:String,default:''},priority:{type:Number,default:0},active:{type:Boolean,default:true},allowSelfApproval:{type:Boolean,default:false},levels:[level]},options);
const request=new mongoose.Schema({
 colid:{type:Number,required:true,index:true},requestno:{type:String,required:true},ledgerid:{type:mongoose.Schema.Types.ObjectId,required:true},bookid:{type:mongoose.Schema.Types.ObjectId,required:true},
 snapshot:{student:String,regno:String,email:String,phone:String,studentstatus:String,academicyear:String,admissionyear:String,semester:String,program:String,programcode:String,courseshortname:String,institution:String,institutionshortname:String,quota:String,feebook:String,bookshortname:String,bookfullname:String,feegroup:String,feecategory:String,feeitem:String,refundable:String},
 collectedPaise:{type:Number,default:0},requestedPaise:{type:Number,required:true},approvedPaise:{type:Number,default:0},deductionPaise:{type:Number,default:0},netPaise:{type:Number,default:0},paidPaise:{type:Number,default:0},balancePaise:{type:Number,default:0},remarks:String,
 state:{type:String,enum:['Draft','Submitted','In Review','Approved','Rejected','Partially Paid','Paid'],default:'Draft',index:true},revision:{type:Number,default:0},workflowid:String,levels:[level],allowSelfApproval:Boolean,currentLevel:{type:Number,default:0},history:[mongoose.Schema.Types.Mixed],createdby:String,createdname:String,approvedby:String,approvedname:String,approvedAt:Date,approvalremarks:String
},options);
request.index({colid:1,requestno:1},{unique:true});request.index({colid:1,ledgerid:1,state:1});request.index({colid:1,'snapshot.regno':1});
const payment=new mongoose.Schema({colid:{type:Number,required:true},requestid:{type:mongoose.Schema.Types.ObjectId,required:true,index:true},idempotencyKey:{type:String,required:true},amountPaise:{type:Number,required:true},paidAt:{type:Date,required:true},mode:{type:String,required:true},reference:String,account:String,bankname:String,chequeno:String,chequedate:Date,remarks:String,recordedby:String,recordedname:String},options);
payment.index({colid:1,idempotencyKey:1},{unique:true});
payment.add({receiptno:String,balanceAfterPaise:Number,ledgerSynced:Boolean,cancelled:{type:Boolean,default:false},cancelledAt:Date,cancelledby:String,cancelledname:String,cancelreason:String,cancelnote:String});
payment.index({colid:1,receiptno:1},{unique:true,partialFilterExpression:{receiptno:{$type:'string'}}});
payment.index({colid:1,paidAt:-1});
payment.index({colid:1,cancelled:1,cancelledAt:-1});
const cancellation=new mongoose.Schema({colid:{type:Number,required:true},paymentid:{type:mongoose.Schema.Types.ObjectId,required:true},requestid:{type:mongoose.Schema.Types.ObjectId,required:true},receiptno:String,reason:String,note:String,actor:String,actorname:String,actorrole:String,date:Date,amountPaise:Number,ledgerUpdated:Boolean,paymentSnapshot:mongoose.Schema.Types.Mixed,requestBefore:mongoose.Schema.Types.Mixed,requestAfter:mongoose.Schema.Types.Mixed,ledgerBefore:mongoose.Schema.Types.Mixed,ledgerAfter:mongoose.Schema.Types.Mixed},{timestamps:true});
cancellation.add({externalReversalConfirmed:Boolean});
cancellation.index({colid:1,paymentid:1},{unique:true});
cancellation.index({colid:1,requestid:1,date:1});
const lock=new mongoose.Schema({colid:Number,ledgerid:mongoose.Schema.Types.ObjectId,revision:{type:Number,default:0}});lock.index({colid:1,ledgerid:1},{unique:true});
module.exports={Book:mongoose.model('FeeRefundBookds',book),Workflow:mongoose.model('FeeRefundWorkflowds',workflow),Request:mongoose.model('FeeRefundRequestds',request),Payment:mongoose.model('FeeRefundPaymentds',payment),Cancellation:mongoose.model('FeeRefundCancellationds',cancellation),Lock:mongoose.model('FeeRefundLockds',lock)};

const mongoose=require('mongoose'),crypto=require('crypto');
const {Book,Workflow,Request,Payment,Cancellation,Lock}=require('../Models/standaloneFeeRefundds');
const Ledger=require('../Models/ledgerstud'),User=require('../Models/user'),Program=require('../Models/mprograms'),Institution=require('../Models/academicmasterinstitutionds'),Legacy=require('../Models/admissionrefundds');
const {text,paise,approvalAmounts,workflowFor,canReview,availablePaise}=require('../utils/feeRefundRules');
const HistoricalRefund=require('../Models/feerefundds');
const objectId=value=>{if(!/^[a-f\d]{24}$/i.test(text(value)))throw Error('Invalid record ID');return text(value);};
const receiptNumber=payment=>payment.receiptno||`FRP-${payment._id}`;
const metadataKeys=['refundlastamount','refunddate','refundmode','refundrefno','refundcomments','refundaccount','refundbankname','refundchequeno','refundchequedate'];
const ledgerMetadata=ledger=>Object.fromEntries(metadataKeys.map(key=>[key,ledger[key]??(['refunddate','refundchequedate'].includes(key)?null:key==='refundlastamount'?0:'')]));
const requestFinance=row=>({state:row.state,paidPaise:row.paidPaise,balancePaise:row.balancePaise,revision:row.revision});
const ledgerFinance=ledger=>({...ledgerMetadata(ledger),refundedamount:ledger.refundedamount||0,feeRefundSyncedPaise:ledger.feeRefundSyncedPaise||0});
async function transaction(fn){const session=await mongoose.startSession();try{let result;await session.withTransaction(async()=>{result=await fn(session);});return result;}finally{await session.endSession();}}
async function lockLedger(colid,ledgerid,session){await Lock.findOneAndUpdate({colid,ledgerid},{$inc:{revision:1}},{upsert:true,new:true,session});}
async function capacity(ledger,session,exclude){if(ledger.programtransferid)return 0;const query={colid:ledger.colid,ledgerid:ledger._id,...(exclude?{_id:{$ne:exclude}}:{})};const requests=await Request.find(query).session(session).lean(),legacy=await Legacy.find({colid:ledger.colid,ledgerid:String(ledger._id)}).session(session).lean(),historical=await HistoricalRefund.find({colid:ledger.colid,ledgerid:String(ledger._id)}).session(session).lean();return Math.max(0,availablePaise(ledger,requests,[...legacy,...historical])-await deskReserved(ledger,session,exclude));}
// Refunds asked for in Fees dashboard admin that are not paid yet. Paid ones are already in the ledger's refunded amount.
async function deskReserved(ledger,session,exclude){const rows=await require('../Models/feesdeskds').Refund.find({colid:ledger.colid,'items.ledgerid':String(ledger._id),state:{$in:['Submitted','In Review','Approved']},...(exclude?{_id:{$ne:exclude}}:{})}).select('items').session(session).lean();return rows.reduce((t,r)=>t+r.items.filter(i=>i.ledgerid===String(ledger._id)).reduce((n,i)=>n+Math.round(Number(i.amount||0)*100),0),0);}
async function snapshot(colid,ledgerid,bookid,session){
 const ledger=await Ledger.findOne({_id:objectId(ledgerid),colid}).session(session).lean();if(!ledger)throw Error('Fee ledger item not found in this institution');
 const user=await User.findOne({colid,regno:ledger.regno,role:/^Student$/i}).sort({updatedAt:-1,_id:-1}).session(session).lean();if(!user)throw Error('Student master record not found for this colid and regno');
 const program=await Program.findOne({colid,year:ledger.academicyear||user.academicyear,programcode:ledger.programcode||user.programcode}).session(session).lean();
 const institutionKey=text(ledger.institution||program?.institution||user.institution),institution=await Institution.findOne({colid,institution:institutionKey}).session(session).lean();
 const book=await Book.findOne({_id:objectId(bookid),colid,active:true}).session(session).lean();if(!book)throw Error('Select an active refund book mapping');
 if(text(ledger.feebook)&&![text(book.feebook),String(book.feebookid)].includes(text(ledger.feebook)))throw Error('Selected book does not match the ledger fee book');
 return {ledger,snapshot:{student:user.name,regno:user.regno,email:user.email,phone:user.phone,studentstatus:text(user.status1|| (Number(user.status)===1?'ACTIVE':'INACTIVE')).toUpperCase(),academicyear:ledger.academicyear||user.academicyear,admissionyear:user.admissionyear,semester:ledger.semester||user.semester,program:program?.program||user.program,programcode:ledger.programcode||user.programcode,courseshortname:text(program?.displayname),institution:institution?.institution||institutionKey,institutionshortname:text(institution?.shortname),quota:text(user.quota),feebook:book.feebook,bookshortname:book.shortname,bookfullname:book.fullname,feegroup:ledger.feegroup,feecategory:ledger.feecategory,feeitem:ledger.feeitem,refundable:/^yes$/i.test(text(ledger.refundable))?'Yes':'No'}};
}
function complete(data){for(const field of ['student','regno','academicyear','admissionyear','semester','program','programcode','courseshortname','institution','institutionshortname','quota','bookshortname','bookfullname','feeitem'])if(!text(data[field]))throw Error(`Missing ${field}. Update the corresponding student, program, institution or book master before submitting.`);if(data.refundable!=='Yes')throw Error('This ledger item is not marked refundable');}
async function createDraft(actor,body){return transaction(async session=>{const {ledger,snapshot:data}=await snapshot(actor.colid,body.ledgerid,body.bookid,session);const requested=paise(body.amount),deduction=paise(body.deduction||0);if(!requested||requested>Math.round(Number(ledger.paid||0)*100)||deduction>requested)throw Error('Requested amount must be within collected fees and deduction cannot exceed it');const [row]=await Request.create([{colid:actor.colid,requestno:`FR-${new Date().getFullYear()}-${crypto.randomUUID().slice(0,8).toUpperCase()}`,ledgerid:ledger._id,bookid:body.bookid,snapshot:data,collectedPaise:Math.round(Number(ledger.paid||0)*100),requestedPaise:requested,deductionPaise:deduction,remarks:text(body.remarks),createdby:actor.email,createdname:actor.name,history:[{action:'Draft created',by:actor.email,date:new Date()}]}],{session});return row;});}
async function editDraft(actor,id,body){const amount=paise(body.amount),deduction=paise(body.deduction||0);if(!amount||deduction>amount)throw Error('Invalid refund or deduction amount');const row=await Request.findOneAndUpdate({_id:objectId(id),colid:actor.colid,state:'Draft',revision:Number(body.revision)},{$set:{requestedPaise:amount,deductionPaise:deduction,remarks:text(body.remarks),bookid:objectId(body.bookid)},$inc:{revision:1},$push:{history:{action:'Draft edited',by:actor.email,name:actor.name,date:new Date()}}},{new:true,runValidators:true});if(!row)throw Error('Draft changed or is no longer editable. Reload it.');return row;}
async function submit(actor,id){return transaction(async session=>{
 const row=await Request.findOne({_id:objectId(id),colid:actor.colid,state:'Draft'}).session(session);if(!row)throw Error('Only draft requests can be submitted');
 await lockLedger(actor.colid,row.ledgerid,session);const {ledger,snapshot:data}=await snapshot(actor.colid,row.ledgerid,row.bookid,session);complete(data);
 const available=await capacity(ledger,session,row._id);if(row.requestedPaise>available)throw Error(`Only ${(available/100).toFixed(2)} remains available for refund after existing requests/refunds`);
 const workflow=workflowFor(await Workflow.find({colid:actor.colid,active:true}).session(session).lean(),data);if(!workflow.levels?.length)throw Error('The selected workflow has no approval levels');
 row.snapshot=data;row.collectedPaise=Math.round(Number(ledger.paid||0)*100);row.workflowid=String(workflow._id);row.levels=workflow.levels;row.allowSelfApproval=workflow.allowSelfApproval;row.currentLevel=0;row.state='Submitted';row.approvedPaise=row.requestedPaise;row.revision++;row.history.push({action:'Submitted',by:actor.email,date:new Date()});await row.save({session});return row;
});}
async function review(actor,id,body){return transaction(async session=>{
 const row=await Request.findOne({_id:objectId(id),colid:actor.colid}).session(session);if(!row||row.revision!==Number(body.revision))throw Error('Request changed. Reload before reviewing');if(!canReview(row,actor))throw Error('You are not the current approver, or self-approval is disabled');
 if(!['Approve','Reject'].includes(body.action))throw Error('Choose Approve or Reject');if(body.action==='Reject'&&!text(body.remarks))throw Error('Rejection remarks are required');
 await lockLedger(actor.colid,row.ledgerid,session);let amounts;
 if(body.action==='Approve'){amounts=approvalAmounts(body.amount,body.deduction,row.requestedPaise);row.approvedPaise=amounts.approvedPaise;row.deductionPaise=amounts.deductionPaise;row.currentLevel++;if(row.currentLevel===row.levels.length){row.netPaise=amounts.netPaise;row.balancePaise=amounts.netPaise;row.state='Approved';row.approvedAt=new Date();row.approvedby=actor.email;row.approvedname=actor.name;row.approvalremarks=text(body.remarks);}else row.state='In Review';}else row.state='Rejected';
 row.revision++;row.history.push({action:body.action,level:body.action==='Approve'?row.currentLevel:row.currentLevel+1,by:actor.email,name:actor.name,date:new Date(),remarks:text(body.remarks),...amounts});await row.save({session});return row;
});}
async function pay(actor,id,body){
 const amount=paise(body.amount),date=new Date(body.paidAt),modes=['Cash','NEFT','RTGS','UPI','Bank transfer','Cheque'];
 const cheque=body.mode==='Cheque',chequeno=cheque?text(body.chequeno):'',chequedate=cheque&&text(body.chequedate)?new Date(body.chequedate):null,bankname=text(body.bankname);
 if(cheque&&(!chequeno||!chequedate||!Number.isFinite(chequedate.getTime())))throw Error('Enter cheque number and a valid cheque date');
 if(!amount||!Number.isFinite(date.getTime())||date>new Date(Date.now()+60000)||!modes.includes(body.mode))throw Error('Enter a positive amount, a valid non-future payment date and payment mode');
 if(body.confirmed!==true||!text(body.account)||!['Cash','Cheque'].includes(body.mode)&&!text(body.reference))throw Error('Confirm actual disbursement and provide paid account and payment reference');
 if(!/^[a-f\d-]{20,80}$/i.test(text(body.idempotencyKey)))throw Error('Payment key is required');
 const verify=existing=>{if(String(existing.requestid)!==text(id)||existing.amountPaise!==amount||existing.mode!==body.mode||existing.reference!==text(body.reference)||existing.account!==text(body.account)||text(existing.bankname)!==bankname||text(existing.chequeno)!==chequeno||(existing.chequedate?new Date(existing.chequedate).getTime():null)!==(chequedate?chequedate.getTime():null)||text(existing.remarks)!==text(body.remarks)||new Date(existing.paidAt).getTime()!==date.getTime())throw Error('This payment key was already used for different payment details');return existing;};
 try{return await transaction(async session=>{
  const existing=await Payment.findOne({colid:actor.colid,idempotencyKey:body.idempotencyKey}).session(session).lean();if(existing)return verify(existing);
  const row=await Request.findOneAndUpdate({_id:objectId(id),colid:actor.colid,state:{$in:['Approved','Partially Paid']},balancePaise:{$gte:amount}},{$inc:{paidPaise:amount,balancePaise:-amount,revision:1}},{new:true,session});if(!row)throw Error('Refund is not approved or payment exceeds the remaining balance');
  await lockLedger(actor.colid,row.ledgerid,session);
  const ledgerQuery={_id:row.ledgerid,colid:actor.colid,regno:row.snapshot.regno};
  const ledger=await Ledger.findOne(ledgerQuery).session(session).lean();
  if(!ledger)throw Error('Linked student ledger item was removed or its regno changed. No refund payment was recorded.');
  const [payment]=await Payment.create([{colid:actor.colid,requestid:row._id,receiptno:`FRP-${new Date().getFullYear()}-${crypto.randomUUID().replace(/-/g,'').slice(0,16).toUpperCase()}`,balanceAfterPaise:row.balancePaise,ledgerSynced:true,idempotencyKey:body.idempotencyKey,amountPaise:amount,paidAt:date,mode:body.mode,reference:text(body.reference),account:text(body.account),bankname,chequeno,chequedate,remarks:text(body.remarks),recordedby:actor.email,recordedname:actor.name}],{session});
  const details={action:'Payment',paymentid:String(payment._id),requestid:String(row._id),requestno:row.requestno,amount:amount/100,date,mode:body.mode,reference:text(body.reference),account:text(body.account),bankname,chequeno,chequedate,remarks:text(body.remarks),recordedby:actor.email,recordedname:actor.name,recordedAt:new Date()};
  // Keep original fee amounts intact; only actual refund metadata is synchronized.
  const baseline=ledger.refundMetadataBaseline===undefined&&!(ledger.refundpaymenthistory||[]).length?{refundMetadataBaseline:ledgerMetadata(ledger)}:{};
  const result=await Ledger.updateOne(ledgerQuery,{$set:{...baseline,refundedamount:(paise(ledger.refundedamount||0)+amount)/100,refundlastamount:amount/100,refunddate:date,refundmode:body.mode,refundrefno:text(body.reference)||chequeno,refundcomments:text(body.remarks),refundaccount:text(body.account),refundbankname:bankname,refundchequeno:chequeno,refundchequedate:chequedate},$inc:{feeRefundSyncedPaise:amount},$push:{refundpaymenthistory:details}},{session});
  if(result.matchedCount!==1)throw Error('Student ledger could not be updated. No refund payment was recorded.');
  row.state=row.balancePaise===0?'Paid':'Partially Paid';row.history.push({action:'Refund payment recorded',paymentid:String(payment._id),amountPaise:amount,by:actor.email,date:new Date()});await row.save({session});return payment;
 });}catch(error){if(error.code===11000){const existing=await Payment.findOne({colid:actor.colid,idempotencyKey:body.idempotencyKey}).lean();if(existing)return verify(existing);}throw error;}
}
async function cancelPayment(actor,id,body){
 if(!text(body.reason)||body.confirmed!==true)throw Error('Enter a cancellation reason and confirm external reversal of the refund payment');
 return transaction(async session=>{
  const payment=await Payment.findOne({_id:objectId(id),colid:actor.colid}).session(session).lean();
  if(!payment)throw Error('Refund receipt not found');
  if(payment.cancelled)return {payment,alreadyCancelled:true};
  const row=await Request.findOne({_id:payment.requestid,colid:actor.colid}).session(session);
  if(!row||!['Approved','Partially Paid','Paid'].includes(row.state)||row.paidPaise<payment.amountPaise||row.balancePaise+payment.amountPaise>row.netPaise)throw Error('Refund totals do not reconcile. No cancellation was made.');
  await lockLedger(actor.colid,row.ledgerid,session);
  const ledgerQuery={_id:row.ledgerid,colid:actor.colid,regno:row.snapshot.regno};
  const ledger=await Ledger.findOne(ledgerQuery).session(session).lean();
  if(!ledger)throw Error('Linked student ledger item not found. No cancellation was made.');
  const amount=payment.amountPaise,now=new Date(),before=requestFinance(row),beforeLedger=ledgerFinance(ledger),history=ledger.refundpaymenthistory||[];
  const mirrored=payment.ledgerSynced===true||history.some(event=>event.action!=='Cancellation'&&String(event.paymentid)===String(payment._id));
  let ledgerUpdate={};
  if(mirrored){
   if(paise(ledger.refundedamount||0)<amount||Number(ledger.feeRefundSyncedPaise||0)<amount)throw Error('Ledger refund totals do not reconcile. Review the audit trail before cancelling.');
   const cancelled=new Set(history.filter(event=>event.action==='Cancellation').map(event=>String(event.reversesPaymentId||event.paymentid)));cancelled.add(String(payment._id));
   const latest=[...history].reverse().find(event=>event.action!=='Cancellation'&&!cancelled.has(String(event.paymentid)));
   const metadata=latest?{refundlastamount:latest.amount,refunddate:latest.date,refundmode:latest.mode,refundrefno:latest.reference||latest.chequeno||'',refundcomments:latest.remarks||'',refundaccount:latest.account||'',refundbankname:latest.bankname||'',refundchequeno:latest.chequeno||'',refundchequedate:latest.chequedate||null}:ledger.refundMetadataBaseline||ledgerMetadata({});
   ledgerUpdate={...metadata,refundedamount:(paise(ledger.refundedamount||0)-amount)/100};
   const result=await Ledger.updateOne(ledgerQuery,{$set:ledgerUpdate,$inc:{feeRefundSyncedPaise:-amount},$push:{refundpaymenthistory:{action:'Cancellation',paymentid:String(payment._id),reversesPaymentId:String(payment._id),requestid:String(row._id),requestno:row.requestno,amount:-amount/100,date:now,mode:payment.mode,reference:payment.reference,chequeno:payment.chequeno,chequedate:payment.chequedate,account:payment.account,bankname:payment.bankname,reason:text(body.reason),remarks:text(body.note),recordedby:actor.email,recordedname:actor.name,recordedAt:now}}},{session});
   if(result.matchedCount!==1)throw Error('Student ledger reversal failed');
  }
  row.paidPaise-=amount;row.balancePaise+=amount;row.state=row.paidPaise===0?'Approved':'Partially Paid';row.revision++;
  row.history.push({action:'Refund payment cancelled',paymentid:String(payment._id),receiptno:receiptNumber(payment),amountPaise:-amount,by:actor.email,name:actor.name,date:now,reason:text(body.reason),remarks:text(body.note),before,after:requestFinance(row)});await row.save({session});
  const updated=await Payment.findOneAndUpdate({_id:payment._id,colid:actor.colid,cancelled:{$ne:true}},{$set:{cancelled:true,cancelledAt:now,cancelledby:actor.email,cancelledname:actor.name,cancelreason:text(body.reason),cancelnote:text(body.note)}},{new:true,session}).lean();
  if(!updated)throw Error('Receipt changed. Reload before cancelling');
  await Cancellation.create([{colid:actor.colid,paymentid:payment._id,requestid:row._id,receiptno:receiptNumber(payment),reason:text(body.reason),note:text(body.note),actor:actor.email,actorname:actor.name,actorrole:actor.role,date:now,amountPaise:amount,externalReversalConfirmed:true,ledgerUpdated:mirrored,paymentSnapshot:payment,requestBefore:before,requestAfter:requestFinance(row),ledgerBefore:beforeLedger,ledgerAfter:mirrored?{...beforeLedger,...ledgerUpdate,feeRefundSyncedPaise:Number(ledger.feeRefundSyncedPaise||0)-amount}:beforeLedger}],{session});
  return {payment:updated,alreadyCancelled:false};
 });
}
module.exports={snapshot,createDraft,editDraft,submit,review,pay,cancelPayment,capacity,objectId,complete,receiptNumber};

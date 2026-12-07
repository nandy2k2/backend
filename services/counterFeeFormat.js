const mongoose=require('mongoose'),crypto=require('crypto');
const Ledger=require('../Models/ledgerstud'),User=require('../Models/user'),Receipt=require('../Models/counterfee2transactionds'),Cheque=require('../Models/chequefeespaymentds'),Meta=require('../Models/counterFeeFormatds');
const {paise,text}=require('../utils/feeRefundRules');
const id=value=>{if(!/^[a-f\d]{24}$/i.test(text(value)))throw Error('Invalid ledger ID');return text(value);};
async function transaction(fn){const session=await mongoose.startSession();try{let result;await session.withTransaction(async()=>{result=await fn(session);});return result;}finally{await session.endSession();}}
function normalized(body){
 if(!['Cash','Cheque','NEFT','RTGS','Card','UPI','PG'].includes(body.paymode))throw Error('Choose a payment mode');
 const date=new Date(body.paiddate),day=text(body.paiddate);const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==day||day>today)throw Error('Choose a valid collection date, not in the future');
 if(!/^[a-f\d-]{20,80}$/i.test(text(body.key)))throw Error('Payment key required');
 if(!Array.isArray(body.items)||!body.items.length)throw Error('Select fee items');
 const items=body.items.map(item=>({id:id(item.id),paise:paise(item.amountreceived)})).sort((a,b)=>a.id.localeCompare(b.id));
 if(items.some(item=>!item.paise)||new Set(items.map(item=>item.id)).size!==items.length)throw Error('Enter positive amounts without duplicate fee items');
 const payload={regno:text(body.regno),paymode:body.paymode,paiddate:day,items};
 for(const field of ['admissiontype','semestername','institution','bookmastername','chequenumber','referenceNumber','bankname','chequebranch','chequedate','remarks'])payload[field]=text(body[field]);
 if(!payload.regno||!payload.admissiontype||!payload.semestername||!payload.institution||!payload.bookmastername)throw Error('Student, admission type, semester name, institution and book master name are required');
 if(payload.paymode==='Cheque'&&(!payload.chequenumber||!/^\d{4}-\d{2}-\d{2}$/.test(payload.chequedate)||!Number.isFinite(new Date(payload.chequedate).getTime())||new Date(payload.chequedate).toISOString().slice(0,10)!==payload.chequedate||!payload.bankname||!payload.chequebranch))throw Error('Enter cheque number, valid cheque date, bank and cheque branch');
 if(!['Cash','Cheque'].includes(payload.paymode)&&!payload.referenceNumber)throw Error('Payment reference is required');
 if(payload.paymode!=='Cheque'){payload.chequenumber='';payload.chequedate='';payload.chequebranch='';}
 return payload;
}
function paymentDetails(p){return [['Bank Name',p.bankname],['Cheque Date',p.chequedate],['Cheque Branch',p.chequebranch]].filter(([,v])=>v).map(([k,v])=>`${k}: ${v}`).join('; ');}
async function post(actor,body){const payload=normalized(body),signature=crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
 const verify=row=>{if(row.signature!==signature)throw Error('This payment key was used for different details. Reload before retrying.');return row;};
 try{return await transaction(async session=>{
  const previous=await Meta.findOne({colid:actor.colid,key:body.key}).session(session).lean();if(previous)return verify(previous);
  const student=await User.findOne({colid:actor.colid,regno:payload.regno,role:/^Student$/i}).select('name email phone address regno academicyear admissionyear program programcode regulation semester section institution quota').session(session).lean();if(!student)throw Error('Student not found in this institution');
  const transactionid=`CF5-${actor.colid}-${crypto.randomUUID().replace(/-/g,'').toUpperCase()}`,paiddate=new Date(payload.paiddate),items=[];
  for(const selected of payload.items){
   const ledger=await Ledger.findOne({_id:selected.id,colid:actor.colid,regno:student.regno}).session(session).lean();
   if(!ledger||paise(ledger.balance||0)<selected.paise)throw Error('A selected fee item is unavailable or its balance changed. Reload fees.');
   const amount=selected.paise/100,paid=(paise(ledger.paid||0)+selected.paise)/100,balance=(paise(ledger.balance)-selected.paise)/100;
   const row={ledgerid:String(ledger._id),...Object.fromEntries(['academicyear','admissionyear','regulation','program','programcode','semester','section'].map(key=>[key,ledger[key]||student[key]||''])),student:student.name,regno:student.regno,email:student.email,phone:student.phone,address:student.address,...Object.fromEntries(['feegroup','feeitem','feecategory','feetype','feebook','cashbook'].map(key=>[key,ledger[key]||''])),amount:ledger.amount,previouspaid:ledger.paid||0,previousbalance:ledger.balance,paidamount:amount,newpaid:paid,newbalance:balance};items.push(row);
   if(payload.paymode==='Cheque')await Cheque.create([{colid:actor.colid,source:'Counter Fee 5',...row,transactionid,originaldate:paiddate,referenceNumber:payload.referenceNumber,chequenumber:payload.chequenumber,paydetails:paymentDetails(payload),remarks:payload.remarks,status:'Pending',chequeamount:amount,collectedby:actor.email,collectedbyname:actor.name}],{session});
   else{
    const inc={paid:amount,balance:-amount},mode=payload.paymode.toLowerCase();if(['cash','upi','card','pg','neft'].includes(mode))inc[mode]=amount;
    const result=await Ledger.updateOne({_id:ledger._id,colid:actor.colid,regno:student.regno,balance:{$gte:amount}},{$inc:inc,$set:{paiddate,paymode:payload.paymode,paydetails:paymentDetails(payload)||payload.referenceNumber,feecounter:actor.email,...(balance===0?{status:'paid'}:{})},$push:{approvalhistory:{action:'Counter Fee 5 Payment',transactionid,user:actor.email,date:new Date(),paiddate,amountreceived:amount,oldpaid:ledger.paid||0,newpaid:paid,oldbalance:ledger.balance,newbalance:balance,remarks:payload.remarks}}},{session});
    if(result.matchedCount!==1)throw Error('Fee balance changed. No payment was posted.');
   }
  }
  const first=items[0],totalpaid=payload.items.reduce((sum,item)=>sum+item.paise,0)/100;
  const receipt={colid:actor.colid,transactionid,paiddate,referenceNumber:payload.referenceNumber,chequenumber:payload.chequenumber,paymode:payload.paymode,paydetails:paymentDetails(payload),remarks:payload.remarks,transactionremarks:payload.remarks,collectedby:actor.email,collectedbyname:actor.name,totalpaid,...Object.fromEntries(['academicyear','admissionyear','regulation','program','programcode','semester','section','student','regno','email','phone','address'].map(key=>[key,first[key]])),items};
  if(payload.paymode!=='Cheque')await Receipt.create([receipt],{session});
  const [meta]=await Meta.create([{colid:actor.colid,key:body.key,signature,transactionid,...Object.fromEntries(['admissiontype','semestername','institution','bookmastername','bankname','chequebranch'].map(key=>[key,payload[key]])),chequedate:payload.chequedate?new Date(payload.chequedate):undefined,collectedby:actor.email,collectedbyname:actor.name,student,receipt,state:payload.paymode==='Cheque'?'Cheque pending':'Posted'}],{session});return meta;
 });}catch(error){if(error.code===11000){const previous=await Meta.findOne({colid:actor.colid,key:body.key}).lean();if(previous)return verify(previous);}throw error;}
}
async function finalizeCheque(actor,transactionid){return transaction(async session=>{
 const meta=await Meta.findOne({colid:actor.colid,transactionid}).session(session);if(!meta)throw Error('Payment not found');
 if(meta.state==='Posted')return meta;
 const cheques=await Cheque.find({colid:actor.colid,transactionid,source:'Counter Fee 5'}).session(session).lean();
 if(!cheques.length||cheques.some(row=>row.status!=='Paid'))throw Error('All cheque items must first be realized in the existing cheque payment page');
 const items=[];for(const item of meta.receipt.items){const cheque=cheques.find(row=>String(row.ledgerid)===item.ledgerid);if(!cheque)throw Error('Cheque items do not match the receipt');const ledger=await Ledger.findOne({_id:item.ledgerid,colid:actor.colid,regno:item.regno}).session(session).lean();const events=(ledger?.approvalhistory||[]).filter(event=>event.action==='Cheque Realized'&&String(event.chequeid)===String(cheque._id));if(events.length!==1||!events[0].amountreceived)throw Error('Unable to verify the realized cheque amount');const event=events[0];items.push({...item,paidamount:paise(event.amountreceived)/100,previouspaid:event.oldpaid,previousbalance:event.oldbalance,newpaid:event.newpaid,newbalance:event.newbalance});}
 const receipt={...meta.receipt,items,totalpaid:items.reduce((sum,item)=>sum+paise(item.paidamount),0)/100};await Receipt.create([receipt],{session});meta.receipt=receipt;meta.state='Posted';await meta.save({session});return meta;
 }).catch(async error=>{if(error.code===11000){const existing=await Meta.findOne({colid:actor.colid,transactionid}).lean();if(existing?.state==='Posted')return existing;}throw error;});}
module.exports={post,finalizeCheque,normalized,paymentDetails};

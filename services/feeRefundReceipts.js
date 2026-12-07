const mongoose=require('mongoose');
const {Request,Payment,Cancellation}=require('../Models/standaloneFeeRefundds');
const Institution=require('../Models/insdetails');
const {objectId,receiptNumber}=require('./feeRefund');
const {text}=require('../utils/feeRefundRules');
const fields={receiptno:'Receipt no',requestno:'Request no',student:'Student',regno:'Enrollment no',academicyear:'Academic year',program:'Program',programcode:'Program code',semester:'Semester',institution:'Institution',feeitem:'Fee item',mode:'Payment mode',reference:'Reference',chequeno:'Cheque no',bankname:'Bank',account:'Paid account',recordedby:'Recorded by',status:'Receipt status',cancelledby:'Cancelled by',cancelreason:'Cancellation reason',amount:'Refund amount'};
function flatten(payment,request){return {...payment,receiptno:receiptNumber(payment),requestno:request.requestno,...Object.fromEntries(['student','regno','academicyear','program','programcode','semester','institution','feeitem'].map(key=>[key,request.snapshot?.[key]||''])),status:payment.cancelled?'Cancelled':'Active',amount:payment.amountPaise/100,currentBalancePaise:request.balancePaise};}
function matches(row,filters=[]){return filters.every(filter=>{if(!Object.hasOwn(fields,filter.field))throw Error('Invalid receipt filter');const values=(filter.values||[]).map(text).filter(Boolean);if(!values.length)return true;const value=row[filter.field];if(['gte','lte'].includes(filter.operator)){const n=Number(values[0]);if(filter.field!=='amount'||!Number.isFinite(n))throw Error('Invalid amount filter');return filter.operator==='gte'?Number(value)>=n:Number(value)<=n;}if(filter.field==='amount'&&filter.operator!=='contains')return values.some(v=>Number.isFinite(Number(v))&&Number(v)===Number(value));return filter.operator==='contains'?text(value).toLowerCase().includes(values[0].toLowerCase()):values.includes(text(value));});}
function range(body){const field=['paidAt','cancelledAt','createdAt'].includes(body.datefield)?body.datefield:'paidAt';const from=body.from?new Date(body.from):null,to=body.to?new Date(body.to):null;if(from&&!Number.isFinite(from.getTime())||to&&!Number.isFinite(to.getTime())||from&&to&&from>to)throw Error('Enter a valid date range');return row=>{if(!from&&!to)return true;const d=new Date(row[field]);return Number.isFinite(d.getTime())&&(!from||d>=from)&&(!to||d<=to);};}
async function loadRows(colid,body={},cancelledOnly=false){
 const inRange=range(body);
 // Validate even when the institution has no receipts.
 for(const filter of body.filters||[])if(!Object.hasOwn(fields,filter.field))throw Error('Invalid receipt filter');
 const requests=await Request.find({colid}).select('snapshot requestno balancePaise').lean(),map=new Map(requests.map(row=>[String(row._id),row]));
 const payments=await Payment.find({colid,...(cancelledOnly?{cancelled:true}:{})}).sort({paidAt:-1,_id:-1}).lean();
 return payments.filter(row=>map.has(String(row.requestid))).map(row=>flatten(row,map.get(String(row.requestid)))).filter(row=>inRange(row)&&matches(row,body.filters));
}
async function getReceipt(colid,id){const session=await mongoose.startSession();try{let result;await session.withTransaction(async()=>{
 const payment=await Payment.findOne({_id:objectId(id),colid}).session(session).lean();if(!payment)throw Error('Refund receipt not found');
 const request=await Request.findOne({_id:payment.requestid,colid}).session(session).lean();if(!request)throw Error('Refund request not found');
 const institution=await Institution.findOne({colid}).session(session).lean();
 const audit=await Cancellation.find({colid,requestid:request._id}).sort({date:1}).session(session).lean();
 result={payment:{...payment,receiptno:receiptNumber(payment)},request,institution:institution||{},audit};
 });return result;}finally{await session.endSession();}}
module.exports={fields,matches,range,loadRows,getReceipt};

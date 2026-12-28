const express = require('express'), jwt = require('jsonwebtoken'), mongoose = require('mongoose');
const Receipt = require('../Models/counterfee2transactionds'), Ledger = require('../Models/ledgerstud'), Audit = require('../Models/counterfeecancellationds'), User = require('../Models/user');
const {reversalItems} = require('../services/counterFeeReversal');
const router = express.Router();
const fields = ['academicyear','student','regno','transactionid','program','programcode','semester','feecategory','feeitem','institution','paymode'];
const escape = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
router.use(async (req,res,next) => {
  try {
    const token = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i,''), process.env.JWT_SECRET);
    const actor = await User.findOne({colid:Number(token.colid),email:token.user,role:{$not:/^Student$/i}}).lean();
    if (!actor) return res.status(403).json({message:'Staff login required'});
    const path = req.path === '/report' ? '/cancel-receipt-report' : '/counter-fee-receipt-cancellation';
    if (!/^All$/i.test(actor.role) && !await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path,access:'Allow'}) && !await require('../services/additionalAccess').hasPage(actor,path)) return res.status(403).json({message:'Receipt cancellation access required'});
    req.actor=actor; next();
  } catch (error) {res.status(401).json({message:'Please log in again'});}
});
function match(req) {
  const conditions = [{colid:req.actor.colid}];
  if(req.body.filters && (!Array.isArray(req.body.filters) || req.body.filters.length>50)) throw Error('Invalid filters');
  for (const filter of req.body.filters || []) {
    if(!filter) continue;
    if (!fields.includes(filter.field) || !String(filter.value || '').trim()) continue;
    const value = {$regex:escape(filter.value),$options:'i'};
    conditions.push(filter.field==='transactionid'?{$or:[{'items.transactionid':value},{receiptno:value}]}:{[`items.${filter.field}`]: value});
  }
  if (req.body.from || req.body.to) {
    const range = {};
    if(req.body.from) range.$gte=new Date(req.body.from);
    if(req.body.to) range.$lte=new Date(req.body.to);
    if(Object.values(range).some(d=>!Number.isFinite(d.getTime()))) throw Error('Invalid paid date range');
    if(range.$gte && range.$lte && range.$gte>range.$lte) throw Error('Paid from must be before paid to');
    conditions.push({'items.paiddate':range});
  }
  return {$and:conditions};
}
router.post('/list',async(req,res) => {
  try {
    // Normalize header fields into item rows before filtering so mixed receipts match correctly.
    const data = await Receipt.aggregate([
      {$match:{colid:req.actor.colid}},
      {$lookup:{from:User.collection.name,let:{regno:'$regno',colid:'$colid'},pipeline:[{$match:{$expr:{$and:[{$eq:['$colid','$$colid']},{$eq:['$regno','$$regno']},{$eq:['$role','Student']}]}}},{$project:{institution:1}}],as:'studentInfo'}},
      {$set:{items:{$map:{input:'$items',as:'item',in:{$mergeObjects:[{transactionid:'$transactionid',paiddate:'$paiddate',paymode:'$paymode',institution:{$ifNull:[{$arrayElemAt:['$studentInfo.institution',0]},'']}},'$$item']}}}}},
      {$match:match(req)}, {$sort:{paiddate:-1,createdAt:-1}}
    ]);
    res.json({data:data.map(({studentInfo,...row})=>row)});
  } catch(error) {res.status(400).json({message:error.message});}
});
router.post('/report',async(req,res) => {
  try {
    const data=await Audit.aggregate([{$match:match(req)},{$unwind:'$items'},{$match:match(req)},{$sort:{cancelledat:-1}}]);
    res.json({data:data.map((row,index)=>({...row.items,_id:String(row._id)+'-'+index,cancelreason:row.cancelreason,cancelnote:row.cancelnote,cancelledat:row.cancelledat,cancelledby:row.cancelledby,transactionid:row.receiptno||row.transactionid}))});
  } catch(error) {res.status(400).json({message:error.message});}
});
router.post('/cancel',async(req,res) => {
  const session=await mongoose.startSession();
  try {
    const reason=String(req.body.cancelreason || '').trim(),note=String(req.body.cancelnote || '').trim();
    if(!reason) throw Error('Cancel reason is required');
    if(!mongoose.isValidObjectId(req.body.id)) throw Error('Select a valid receipt');
    await session.withTransaction(async()=>{
      const receipt=await Receipt.findOneAndUpdate({_id:req.body.id,colid:req.actor.colid,cancelled:{$ne:true}},{$set:{cancelled:true,cancelreason:reason,cancelnote:note,cancelledby:req.actor.email,cancelledat:new Date()}},{new:true,session}).lean();
      if(!receipt) throw Error('Receipt not found or already cancelled');
      const snapshots=[];
      for(const entry of reversalItems(receipt)) {
        const ledger=await Ledger.findOne({_id:entry.id,colid:req.actor.colid}).session(session).lean();
        if(!ledger || !Number.isFinite(ledger.paid) || !Number.isFinite(ledger.balance) || ledger.paid + 0.000001 < entry.amount) throw Error('Ledger payment cannot be reversed. No changes were made.');
        if(ledger.examformarchiveid) throw Error('The exam form of this fee was deleted and its money is in the credit ledger. No changes were made.');
        if(ledger.programtransferid) throw Error('The student moved to another program and a fee of this receipt was closed. No changes were made.');
        const mode=String(receipt.paymode || '').toLowerCase();
        const inc={paid:-entry.amount,balance:entry.amount};
        if(['cash','upi','cheque','card','pg','neft'].includes(mode)) {
          if(Number(ledger[mode] || 0) + 0.000001 < entry.amount) throw Error('Ledger payment mode total is inconsistent; review before cancellation');
          inc[mode]=-entry.amount;
        }
        await Ledger.updateOne({_id:ledger._id,colid:req.actor.colid},{$inc:inc,$set:{status:'pending'},$push:{approvalhistory:{action:'Counter fee receipt cancelled',transactionid:receipt.transactionid,amount:entry.amount,user:req.actor.email,date:new Date(),reason,note,oldpaid:ledger.paid,newpaid:ledger.paid-entry.amount,oldbalance:ledger.balance,newbalance:ledger.balance+entry.amount}}},{session});
        const student=await User.findOne({colid:req.actor.colid,regno:ledger.regno,role:'Student'}).select('institution').session(session).lean();
        for(const item of receipt.items.filter(i=>String(i.ledgerid)===entry.id)) snapshots.push({...item,paiddate:receipt.paiddate,paymode:receipt.paymode,transactionid:receipt.transactionid,institution:student?.institution || ledger.institution || ''});
      }
      // Money that came from the credit ledger goes back there.
      if(receipt.paymode==='Credit ledger') await require('../services/creditLedger').giveBack(req.actor.colid,receipt.transactionid,req.actor.email,session);
      if(receipt.pdcid) await require('../services/feesRefundDesk').reopenPdc(req.actor.colid,receipt,req.actor.email,session);
      await Audit.create([{colid:req.actor.colid,receiptid:receipt._id,transactionid:receipt.transactionid,receiptno:receipt.receiptno,totalpaid:receipt.totalpaid,cancelreason:reason,cancelnote:note,cancelledby:req.actor.email,cancelledat:new Date(),items:snapshots}],{session});
    });
    res.json({message:'Receipt cancelled and ledger balances reversed'});
  } catch(error) {res.status(400).json({message:error.code===11000?'Receipt already cancelled':error.code===20?'Receipt cancellation requires MongoDB transaction support. No balances were changed.':error.message});}
  finally {await session.endSession();}
});
module.exports=router;

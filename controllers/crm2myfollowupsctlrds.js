const router=require('express').Router(),jwt=require('jsonwebtoken');
const User=require('../Models/user'),{Lead}=require('../Models/crm2ds'),{Task}=require('../Models/crm2leadrecordsds'),Program=require('../Models/mprograms');
const {followupRanges}=require('../utils/crm2FollowupDays'),{buildDays}=require('../utils/crm2MyFollowups'),{yearScope}=require('../utils/crm2DashboardScope');
const text=value=>String(value||'').trim(),exact=value=>new RegExp('^'+text(value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$','i');
const wrap=fn=>async(req,res)=>{try{
  const identity=jwt.verify(text(req.get('authorization')).replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);
  if(!identity.user||!Number(identity.colid))throw Error('A valid staff session is required');
  const actor=await User.findOne({colid:Number(identity.colid),email:exact(identity.user),role:{$not:/^Student$/i}}).select('name email colid role').lean();
  if(!actor)return res.status(403).json({message:'A staff login is required'});
  req.actor=actor;const year=text(req.query.academicyear);
  req.owned={colid:actor.colid,[/^telecaller$/i.test(actor.role)?'telecalleremail':'counselloremail']:exact(actor.email),...yearScope(year)};
  await fn(req,res);
}catch(error){res.status(400).json({message:error.message});}};
router.get('/options',wrap(async(req,res)=>res.json({years:(await Program.distinct('year',{colid:req.actor.colid})).filter(Boolean).sort().reverse()})));
router.get('/',wrap(async(req,res)=>{
  const now=new Date(),ranges=followupRanges(now),range={$gte:ranges.today.$gte,$lt:ranges.dayAfter.$lt},year=text(req.query.academicyear);
  const ownedIds=await Lead.distinct('_id',req.owned);
  const taskQuery={colid:req.actor.colid,leadid:{$in:ownedIds},status:{$in:['Open','Pending']},duedate:range,...(year?{$or:[{academicyear:year},{academicyear:{$in:[null,'']}}]}:{})};
  const tasks=await Task.find(taskQuery).select('colid leadid task duedate status').lean();
  const query={$and:[req.owned,{$or:[{followupdate:range},{_id:{$in:[...new Set(tasks.map(task=>String(task.leadid)))]}}]}]};
  const leads=await Lead.find(query).select('colid name email phone academicyear source utmsource pipeline leadgroup crmcategory category admitted active followupdate counsellorname counselloremail programsinterested.program programsinterested.programcode programsinterested.academicyear').lean();
  res.json({days:buildDays(leads,tasks,now),timezone:'Asia/Kolkata',generatedAt:now,ownership:/^telecaller$/i.test(req.actor.role)?'telecaller':'counsellor'});
}));
router.get('/lead/:id',wrap(async(req,res)=>{
  if(!/^[a-f\d]{24}$/i.test(req.params.id))throw Error('Invalid lead');
  const lead=await Lead.findOne({...req.owned,_id:req.params.id}).select('-password -emailkey -phonekey -interactions').lean();
  if(!lead)return res.status(404).json({message:'Lead not found or no longer assigned to you'});
  res.json({data:lead});
}));
module.exports=router;

const express=require('express'),jwt=require('jsonwebtoken');
const User=require('../Models/user'),{Lead}=require('../Models/crm2ds'),{Task}=require('../Models/crm2leadrecordsds'),Program=require('../Models/mprograms');
const {followupRanges}=require('../utils/crm2FollowupDays'),{buildDays}=require('../utils/crm2MyFollowups'),{yearScope}=require('../utils/crm2DashboardScope');
const text=value=>String(value||'').trim(),exact=value=>new RegExp('^'+text(value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$','i');
function createRouter({admin=false}={}){
const router=express.Router();
const wrap=fn=>async(req,res)=>{try{
  const identity=jwt.verify(text(req.get('authorization')).replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);
  if(!identity.user||!Number(identity.colid))throw Error('A valid staff session is required');
  const actor=await User.findOne({colid:Number(identity.colid),email:exact(identity.user),role:{$not:/^Student$/i}}).select('name email colid role').lean();
  if(!actor)return res.status(403).json({message:'A staff login is required'});
  if(admin&&!/^All$/i.test(actor.role)&&!await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path:'/crm2-admin-followup',access:'Allow'})&&!await require('../services/additionalAccess').hasPage(actor,'/crm2-admin-followup'))return res.status(403).json({message:'CRM Admin followup access is required'});
  req.actor=actor;const year=text(req.query.academicyear);
  const counsellor=admin?text(req.query.counselloremail).toLowerCase():'';
  if(counsellor&&!await User.exists({colid:actor.colid,email:exact(counsellor),role:{$not:/^Student$/i}}))throw Error('Select a counsellor from this institution');
  req.counsellor=counsellor;
  req.owned={colid:actor.colid,...(!admin?{[/^telecaller$/i.test(actor.role)?'telecalleremail':'counselloremail']:exact(actor.email)}:counsellor?{counselloremail:exact(counsellor)}:{}),...yearScope(year)};
  await fn(req,res);
}catch(error){res.status(400).json({message:error.message});}};
router.get('/options',wrap(async(req,res)=>{
  const [years,counsellors]=await Promise.all([Program.distinct('year',{colid:req.actor.colid}),admin?User.find({colid:req.actor.colid,role:{$not:/^Student$/i}}).select('name email').sort({name:1}).lean():[]]);
  res.json({years:years.filter(Boolean).sort().reverse(),...(admin?{counsellors}: {})});
}));
router.get('/',wrap(async(req,res)=>{
  const now=new Date(),ranges=followupRanges(now),range={$gte:ranges.today.$gte,$lt:ranges.dayAfter.$lt},year=text(req.query.academicyear);
  const ownedIds=admin&&!req.counsellor?null:await Lead.distinct('_id',req.owned);
  const taskQuery={colid:req.actor.colid,...(ownedIds?{leadid:{$in:ownedIds}}:{}),status:{$in:['Open','Pending']},duedate:range,...(year?{$or:[{academicyear:year},{academicyear:{$in:[null,'']}}]}:{})};
  const tasks=await Task.find(taskQuery).select('colid leadid task duedate status').lean();
  const query={$and:[req.owned,{$or:[{followupdate:range},{_id:{$in:[...new Set(tasks.map(task=>String(task.leadid)))]}}]}]};
  const leads=await Lead.find(query).select('colid name email phone academicyear source utmsource pipeline leadgroup crmcategory category admitted active followupdate counsellorname counselloremail telecallername telecalleremail programsinterested.program programsinterested.programcode programsinterested.academicyear').lean();
  res.json({days:buildDays(leads,tasks,now),timezone:'Asia/Kolkata',generatedAt:now,ownership:admin?'admin':/^telecaller$/i.test(req.actor.role)?'telecaller':'counsellor',...(admin?{counselloremail:req.counsellor}: {})});
}));
router.get('/lead/:id',wrap(async(req,res)=>{
  if(!/^[a-f\d]{24}$/i.test(req.params.id))throw Error('Invalid lead');
  const lead=await Lead.findOne({...req.owned,_id:req.params.id}).select('-password -emailkey -phonekey -interactions').lean();
  if(!lead)return res.status(404).json({message:admin?'Lead not found in this institution':'Lead not found or no longer assigned to you'});
  res.json({data:lead});
}));
return router;
}
module.exports=createRouter();
module.exports.createRouter=createRouter;

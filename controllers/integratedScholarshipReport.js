const router=require('express').Router(),jwt=require('jsonwebtoken');
const User=require('../Models/user'),Audit=require('../Models/adhocscholarshipds'),Institution=require('../Models/insdetails');
const report=require('../services/integratedScholarshipReport');
router.use(async(req,res,next)=>{try{const identity=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);if(!identity.user||!Number(identity.colid))throw Error();const actor=await User.findOne({colid:Number(identity.colid),email:identity.user,role:{$not:/^Student$/i}}).select('colid name email role').lean();if(!actor)return res.status(403).json({message:'Staff login required'});const path='/admission-scholarship-integrated-report',excluded=await require('../Models/userPageExclusion').exists({colid:actor.colid,userid:actor._id,role:actor.role,denied:path});if(excluded||!/^All$/i.test(actor.role)&&!await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path,access:'Allow'})&&!await require('../services/additionalAccess').hasPage(actor,path))return res.status(403).json({message:'Scholarship report access required'});req.actor=actor;next();}catch{res.status(401).json({message:'Please log in again'});}});
const handle=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){res.status(400).json({message:e.message});}};
router.get('/options',handle(async(req,res)=>{const rows=await report.load(req.actor.colid),options={};for(const field of Object.keys(report.filterFields))options[field]=[...new Set(rows.map(row=>row[field]).filter(value=>value!=null&&value!=='').map(String))].sort();res.json({years:[...new Set(rows.map(row=>row.academicyear).filter(Boolean))].sort().reverse(),options});}));
router.post('/search',handle(async(req,res)=>{if(!req.body.academicyear)return res.status(400).json({message:'Select an academic year'});const rows=report.filterRows(await report.load(req.actor.colid),req.body);res.json({rows,institution:await Institution.findOne({colid:req.actor.colid}).lean()||{}});}));
router.get('/history/:id',handle(async(req,res)=>{
 const match=/^(adhoc|master):([a-f\\d]{24})$/i.exec(req.params.id);
 if(!match)throw Error('Invalid record ID');
 const colid=req.actor.colid,id=match[2];
 if(match[1]==='adhoc'){
  const row=await Audit.findOne({_id:id,colid}).lean();
  if(!row)throw Error('Scholarship record not found');
  const history=row.ledgerid?await Audit.find({colid,regno:row.regno,ledgerid:row.ledgerid}).sort({createdAt:-1,_id:-1}).lean():[row];
  return res.json({row,history});
 }
 const row=await require('../Models/admissionscholarshipapplicationds').findOne({_id:id,colid}).lean();
 if(!row)throw Error('Scholarship application not found');
 const master=await require('../Models/admissionscholarshipds').findOne({_id:row.scholarshipid,colid}).lean();
 const credit=await require('../Models/ledgerstud').findOne({_id:row.ledgerid,colid,regno:row.regno}).select('reference careofname careofemail documentlink').lean();
 res.json({row:{...credit,...row},history:[{...row,newconcession:row.amount,actor:row.user}],master});
}));
module.exports=router;

const router=require('express').Router(),jwt=require('jsonwebtoken');
const User=require('../Models/user'),Institution=require('../Models/insdetails');
const report=require('../services/feesTemplateReports');
router.use('/:kind',async(req,res,next)=>{
 try{
  if(!Object.hasOwn(report.definitions,req.params.kind))return res.status(404).json({message:'Unknown report'});
  const definition=report.definitions[req.params.kind];
  const identity=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);
  if(!identity.user||!Number(identity.colid))throw Error('Invalid identity');
  const actor=await User.findOne({colid:Number(identity.colid),email:identity.user,role:{$not:/^Student$/i}}).select('colid role name email').lean();
  if(!actor)return res.status(403).json({message:'Staff login required'});
  const path=definition.path,excluded=await require('../Models/userPageExclusion').exists({colid:actor.colid,userid:actor._id,role:actor.role,denied:path});
  if(excluded||!/^All$/i.test(actor.role)&&!await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path,access:'Allow'})&&!await require('../services/additionalAccess').hasPage(actor,path))return res.status(403).json({message:'Report access required'});
  req.actor=actor;next();
 }catch{res.status(401).json({message:'Please log in again'});}
});
const handle=fn=>async(req,res)=>{try{await fn(req,res);}catch(error){res.status(400).json({message:error.message});}};
router.get('/:kind/options',handle(async(req,res)=>res.json(await report.options(req.params.kind,req.actor.colid))));
router.get('/:kind/values',handle(async(req,res)=>res.json({values:await report.fieldOptions(req.params.kind,req.actor.colid,String(req.query.field||''),String(req.query.search||''))})));
router.post('/:kind/search',handle(async(req,res)=>{
 const kind=req.params.kind;
 if(kind.startsWith('admission-')&&!String(req.body.year||'').trim())throw Error('Select an admission year');
 if(kind.startsWith('daily-')&&(!req.body.from||!req.body.to))throw Error('Select collection from and to dates');
 const data=await report.load(kind,req.actor.colid,req.body);
 res.json({...data,institution:await Institution.findOne({colid:req.actor.colid}).lean()||{}});
}));
module.exports=router;

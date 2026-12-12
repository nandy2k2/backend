const router=require('express').Router(),jwt=require('jsonwebtoken'),mongoose=require('mongoose');
const Center=require('../Models/examinationcenterds'),Institution=require('../Models/academicmasterinstitutionds'),User=require('../Models/user');
const fields=['centername','centercode','description','institution','active'],text=value=>String(value??'').trim();
function payload(body,institutions){const value=Object.fromEntries(fields.map(field=>[field,text(body[field])]));value.active=value.active||'Yes';if(!value.centername||!value.centercode||value.centername.length>300||value.centercode.length>100)throw Error('Enter center name (up to 300 characters) and code (up to 100 characters)');if(value.description.length>6000)throw Error('Description is too long');if(!['Yes','No'].includes(value.active))throw Error('Active must be Yes or No');if(!institutions.includes(value.institution))throw Error('Select an institution from Institution master');return value;}
router.use(async(req,res,next)=>{try{
 const identity=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);if(!identity.user||!Number(identity.colid))throw Error('Invalid login');
 const actor=await User.findOne({colid:Number(identity.colid),email:identity.user,role:{$not:/^Student$/i}}).select('colid email role name').lean();if(!actor)return res.status(403).json({message:'Staff login required'});
 const path=req.path==='/choices'?(req.query?.page||'/conduct-exam-hall-ticket-2b'):'/conduct-exam-examination-center-master';
 if(!['/conduct-exam-hall-ticket-2b','/conduct-exam-daba-report-new-2','/conduct-exam-daba-report-new-2a','/conduct-exam-daba-report-new-2b','/conduct-exam-daba-report-new-2c','/conduct-exam-daba-report-new-2c1','/conduct-exam-examination-center-master'].includes(path))return res.status(400).json({message:'Invalid examination center page'});
 const excluded=await require('../Models/userPageExclusion').exists({colid:actor.colid,userid:actor._id,role:actor.role,denied:path});
 if(!/^Sysadmin$/i.test(actor.role)&&(excluded||!/^All$/i.test(actor.role)&&!await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path,access:'Allow'})&&!await require('../services/additionalAccess').hasPage(actor,path)))return res.status(403).json({message:'Examination center access required'});
 req.actor=actor;next();
}catch{res.status(401).json({message:'Please log in again'});}});
const handle=fn=>async(req,res)=>{try{await fn(req,res);}catch(error){res.status(400).json({message:error.code===11000?'This center code already exists in your institution':error.message});}};
router.get('/list',handle(async(req,res)=>res.json({rows:await Center.find({colid:req.actor.colid}).sort({centername:1,centercode:1}).lean(),institutions:await Institution.distinct('institution',{colid:req.actor.colid})})));
router.get('/choices',handle(async(req,res)=>res.json({rows:await Center.find({colid:req.actor.colid,active:'Yes'}).select('centername centercode institution description active').sort({centername:1,centercode:1}).lean()})));
router.post('/save',handle(async(req,res)=>{
 const value={...payload(req.body,await Institution.distinct('institution',{colid:req.actor.colid})),colid:req.actor.colid,user:req.actor.email};
 if(req.body.id&&!mongoose.isValidObjectId(req.body.id))throw Error('Invalid center ID');
 const row=req.body.id?await Center.findOneAndUpdate({_id:req.body.id,colid:req.actor.colid},{$set:value},{new:true,runValidators:true}):await Center.create(value);
 if(!row)throw Error('Examination center not found');res.json({row,message:'Examination center saved'});
}));
router.post('/delete',handle(async(req,res)=>{
 if(!Array.isArray(req.body.ids)||!req.body.ids.length||req.body.ids.length>1000||!req.body.ids.every(mongoose.isValidObjectId))throw Error('Select up to 1,000 examination centers');
 const result=await Center.deleteMany({colid:req.actor.colid,_id:{$in:req.body.ids}});res.json({deleted:result.deletedCount,message:`${result.deletedCount} examination center(s) deleted`});
}));
router.post('/bulk',handle(async(req,res)=>{
 if(!Array.isArray(req.body.rows)||!req.body.rows.length||req.body.rows.length>1000)throw Error('Upload between 1 and 1,000 rows');
 const institutions=await Institution.distinct('institution',{colid:req.actor.colid}),errors=[];let saved=0;
 for(const [index,input] of req.body.rows.entries()){try{await Center.create({...payload(input,institutions),colid:req.actor.colid,user:req.actor.email});saved++;}catch(error){errors.push({row:index+2,message:error.code===11000?'Center code already exists':error.message});}}
 res.json({saved,errors,message:`${saved} examination center(s) uploaded; ${errors.length} row(s) skipped`});
}));
router._test={payload};module.exports=router;

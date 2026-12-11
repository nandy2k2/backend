const router=require('express').Router(),jwt=require('jsonwebtoken'),mongoose=require('mongoose');
const User=require('../Models/user'),Institution=require('../Models/insdetails'),Master=require('../Models/academicmasterinstitutionds');
const {generate,styles}=require('../services/undertaking1');
const run=fn=>async(req,res,next)=>{try{await fn(req,res,next);}catch(e){res.status(e.status||400).json({message:e.message});}};
const fields='name email phone designation department institution role regno';
router.use(run(async(req,res,next)=>{
 let actor;try{const identity=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);if(identity.purpose)throw Error();actor=await require('../services/linkedInstitutionSession').actor(identity);if(!actor?.colid)throw Error();}catch{return res.status(401).json({message:'Please log in again'});}
 const path='/undertaking-1';if(!/^sysadmin$/i.test(actor.role)){
  const excluded=await require('../Models/userPageExclusion').exists({colid:actor.colid,userid:actor._id,role:actor.role,denied:path});
  if(excluded||!/^all$/i.test(actor.role)&&!await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path,access:'Allow'})&&!await require('../services/additionalAccess').hasPage(actor,path))return res.status(403).json({message:'Page access is required'});
 }
 req.actor=actor;next();
}));
router.get('/options',run(async(req,res)=>{
 const query={colid:req.actor.colid};
 const [roles,institutions,departments]=await Promise.all(['role','institution','department'].map(field=>User.distinct(field,query)));
 res.json(Object.fromEntries(Object.entries({roles,institutions,departments}).map(([key,list])=>[key,list.filter(v=>typeof v==='string'&&v.trim()).sort()])));
}));
router.get('/users',run(async(req,res)=>{
 const query={colid:req.actor.colid};for(const field of ['role','institution','department'])if(typeof req.query[field]==='string'&&req.query[field].trim())query[field]=req.query[field].trim();
 if(typeof req.query.search==='string'&&req.query.search.trim()){
  const value=req.query.search.trim().slice(0,200).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');query.$or=['name','email','phone','regno'].map(field=>({[field]:{$regex:value,$options:'i'}}));
 }
 res.json({rows:await User.find(query).select(fields).sort({name:1,_id:1}).limit(50).lean()});
}));
router.post('/generate',run(async(req,res)=>{
 const id=req.body.userid;if(typeof id!=='string'||!mongoose.isValidObjectId(id))return res.status(400).json({message:'Select a user'});
 const date=req.body.date;if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)return res.status(400).json({message:'Select a valid undertaking date'});
 const colid=req.actor.colid,person=await User.findOne({_id:id,colid}).select(fields).lean();if(!person)return res.status(404).json({message:'User not found in this institution'});
 const details=await Institution.findOne({colid}).lean();
 let name=person.institution?.trim()||details?.institutionname||'',address=details?.address||'';
 if(person.institution){const master=await Master.findOne({colid,$or:[{institution:person.institution},{institutioncode:person.institution},{shortname:person.institution}]}).lean();if(master)name=master.institution;}
 // Never attach another institute's address when its name is known to differ.
 if(person.institution&&details?.institutionname&&name.trim().toLowerCase()!==details.institutionname.trim().toLowerCase())address='';
 res.json({html:generate(person,{name,address},new Date(date).toLocaleDateString('en-GB',{timeZone:'Asia/Kolkata'})),styles,person,institution:{name,address}});
}));
module.exports=router;

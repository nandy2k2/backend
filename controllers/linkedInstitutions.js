const router = require('express').Router();
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Linked = require('../Models/linkedinstitutionds');
const User = require('../Models/user');
const text = value => String(value ?? '').trim();
function positiveColid(value) {
 const colid=Number(value);
 if(!Number.isSafeInteger(colid)||colid<=0)throw Error('Enter a valid colid');
 return colid;
}
const handle = fn => async(req,res) => {
 try{await fn(req,res);}catch(e){res.status(e.code===11000?409:400).json({message:e.code===11000?'This colid is already linked. Edit the existing institution.':e.message});}
};
const attempts=new Map();
function publicGuard(req,res,next){
 res.set('Cache-Control','no-store');
 const now=Date.now();for(const [key,value] of attempts)if(value.until<=now)attempts.delete(key);
 const key=`${req.ip}:${req.method}`,entry=attempts.get(key)||{count:0,until:now+15*60000};
 if(attempts.size>10000||++entry.count>(req.method==='POST'?20:100))return res.status(429).json({message:'Too many attempts. Please try again later.'});
 attempts.set(key,entry);next();
}
router.get('/choices',publicGuard,handle(async(req,res)=>{
 const colid=positiveColid(req.query.colid);
 res.json({rows:await Linked.find({colid}).select('institutionname').sort({institutionname:1,_id:1}).lean()});
}));
router.post('/login',publicGuard,handle(async(req,res)=>{
 const colid=positiveColid(req.body.colid);
 if(!mongoose.isValidObjectId(req.body.institutionid))throw Error('Select a linked institution');
 const link=await Linked.findOne({_id:req.body.institutionid,colid}).lean();
 if(!link)throw Error('This institution is not linked. Refresh the login page and select again.');
 if(typeof req.body.email!=='string'||typeof req.body.password!=='string'||!text(req.body.email)||!req.body.password||req.body.password.length>256)throw Error('Enter username and password');
 // Validate the parent account first, then issue a signed linked-college session.
 req.institutionLoginScope={colid};
 req.query={email:text(req.body.email).toLowerCase(),password:req.body.password};
 const response=Object.create(res);
 response.status=code=>{res.status(code);return response;};
 response.json=data=>res.json(require('../services/linkedInstitutionSession').switchResponse(data,link));
 await require('./facapicontroller').loginapi(req,response);
}));
router.use(async(req,res,next)=>{
 try{
  const identity=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);
  const colid=positiveColid(identity.colid);
  const actor=identity.parentcolid?await require('../services/linkedInstitutionSession').actor(identity):await User.findOne({colid,email:identity.user,role:{$not:/^Student$/i}}).select('colid role email').lean();
  if(!actor||/^Student$/i.test(actor.role))return res.status(403).json({message:'Staff login required'});
  if((req.body?.colid!==undefined&&Number(req.body.colid)!==colid)||(req.query.colid!==undefined&&Number(req.query.colid)!==colid))return res.status(403).json({message:'Institution mismatch'});
  const path='/linked-institutions';
  const denied=await require('../Models/userPageExclusion').exists({colid,userid:actor._id,role:actor.role,denied:path});
  const allowed=/^(All|Sysadmin)$/i.test(actor.role)||await require('../Models/menuaccessds').exists({colid,role:actor.role,path,access:'Allow'})||await require('../services/additionalAccess').hasPage(actor,path);
  if(denied||!allowed)return res.status(403).json({message:'Linked institutions access required'});
  req.actor=actor;next();
 }catch{res.status(401).json({message:'Please log in again'});}
});
router.get('/',handle(async(req,res)=>{
 res.json({rows:await Linked.find({colid:req.actor.colid}).sort({institutionname:1,_id:1}).lean()});
}));
router.post('/save',handle(async(req,res)=>{
 const linkedcolid=positiveColid(req.body.linkedcolid),institutionname=text(req.body.institutionname),description=text(req.body.description);
 if(!institutionname||institutionname.length>300)throw Error('Enter institution name (up to 300 characters)');
 if(description.length>4000)throw Error('Description must not exceed 4000 characters');
 if(req.body.id&&!mongoose.isValidObjectId(req.body.id))throw Error('Invalid linked institution');
 const value={colid:req.actor.colid,linkedcolid,institutionname,description,user:req.actor.email};
 const row=req.body.id?await Linked.findOneAndUpdate({_id:req.body.id,colid:req.actor.colid},{$set:value},{new:true,runValidators:true}):await Linked.create(value);
 if(!row)throw Error('Linked institution was not found');res.json({row,message:'Linked institution saved'});
}));
router.post('/delete',handle(async(req,res)=>{
 if(!Array.isArray(req.body.ids)||!req.body.ids.length||req.body.ids.length>1000||!req.body.ids.every(mongoose.isValidObjectId))throw Error('Select up to 1,000 linked institutions');
 const result=await Linked.deleteMany({colid:req.actor.colid,_id:{$in:req.body.ids}});res.json({deleted:result.deletedCount});
}));
module.exports=router;

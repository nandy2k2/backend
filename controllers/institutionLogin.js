const router=require('express').Router(),mongoose=require('mongoose');
const Institution=require('../Models/academicmasterinstitutionds');
const attempts=new Map();
router.use((req,res,next)=>{
 res.set('Cache-Control','no-store');const now=Date.now();
 for(const [key,value] of attempts)if(value.until<=now)attempts.delete(key);
 const key=String(req.ip),limit=req.method==='POST'?20:100,bucket=key+req.method;
 const item=attempts.get(bucket)||{count:0,until:now+15*60000};item.count++;attempts.set(bucket,item);
 if(item.count>limit||attempts.size>10000)return res.status(429).json({message:'Too many attempts. Please try again later.'});next();
});
const colid=value=>{const number=Number(value);if(!Number.isSafeInteger(number)||number<=0)throw Error('A valid colid is required in the login link');return number;};
router.get('/institutions',async(req,res)=>{try{res.json(await Institution.find({colid:colid(req.query.colid)}).select('institution').sort({institution:1}).lean());}catch(e){res.status(400).json({message:e.message});}});
router.post('/login',async(req,res)=>{
 try{
  const id=colid(req.body.colid);
  if(!mongoose.isValidObjectId(req.body.institutionid))throw Error('Select an institution');
  const institution=await Institution.findOne({_id:req.body.institutionid,colid:id}).select('institution').lean();
  if(!institution||typeof req.body.email!=='string'||typeof req.body.password!=='string'||!req.body.email.trim()||!req.body.password||req.body.password.length>256)throw Error('Enter institution, username and password');
  req.institutionLoginScope={colid:id,institution:institution.institution};
  req.institutionDashboardId=String(institution._id);
  req.query={email:req.body.email.trim().toLowerCase(),password:req.body.password};
  await require('./facapicontroller').loginapi(req,res);
 }catch(e){res.status(400).json({message:e.message});}
});
module.exports=router;

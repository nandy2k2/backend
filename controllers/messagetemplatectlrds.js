const router=require('express').Router(),Model=require('../Models/messagetemplateds');
const text=value=>typeof value==='string'?value.trim():'';
function fields(body){
  const row={name:text(body.name),mode:text(body.mode).toLowerCase(),subject:text(body.subject),message:text(body.message)};
  if(!row.name||!row.message||!['email','whatsapp','sms'].includes(row.mode))throw Error('Name, mode (email/whatsapp/sms) and message are required');
  return row;
}
const wrap=fn=>async(req,res)=>{try{
  const identity=require('jsonwebtoken').verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);
  const email=text(identity.user).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const actor=await require('../Models/user').findOne({colid:Number(identity.colid),email:new RegExp('^'+email+'$','i'),role:{$not:/^Student$/i}}).select('email colid').lean();
  if(!actor)return res.status(403).json({message:'A staff login is required'});
  req.actor=actor;await fn(req,res);
}catch(error){res.status(400).json({message:error.message});}};
router.get('/',wrap(async(req,res)=>{
  const query={colid:req.actor.colid};
  for(const field of ['name','mode','subject','message'])if(text(req.query[field]))query[field]=new RegExp(text(req.query[field]).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i');
  res.json({data:await Model.find(query).sort({updatedAt:-1}).lean()});
}));
router.post('/',wrap(async(req,res)=>{
  const row={...fields(req.body),updatedby:req.actor.email};
  const data=req.body.id?await Model.findOneAndUpdate({_id:req.body.id,colid:req.actor.colid},{$set:row},{new:true,runValidators:true}):await Model.create({...row,colid:req.actor.colid});
  if(!data)return res.status(404).json({message:'Template not found'});
  res.json({data,message:'Template saved'});
}));
router.post('/delete',wrap(async(req,res)=>{
  const ids=Array.isArray(req.body.ids)?req.body.ids:[];
  if(!ids.length)throw Error('Select templates to delete');
  const result=await Model.deleteMany({colid:req.actor.colid,_id:{$in:ids}});
  res.json({deleted:result.deletedCount,message:'Templates deleted'});
}));
router.post('/bulk',wrap(async(req,res)=>{
  if(!Array.isArray(req.body.rows)||!req.body.rows.length)throw Error('Upload a file containing template rows');
  const rows=[],errors=[];
  req.body.rows.forEach((row,index)=>{try{rows.push({...fields(row),colid:req.actor.colid,updatedby:req.actor.email});}catch(error){errors.push({row:index+2,message:error.message});}});
  if(rows.length)await Model.insertMany(rows);
  res.json({saved:rows.length,errors});
}));
module.exports=router;
module.exports.fields=fields;

const router=require('express').Router(),mongoose=require('mongoose'),jwt=require('jsonwebtoken');
const Dates=require('../Models/feespaymentdateds'),Ledger=require('../Models/ledgerstud'),User=require('../Models/user'),Programs=require('../Models/mprograms');
const {text,payload,scope}=require('../services/feesPaymentDate');
const path='/fees-payment-date';
const wrap=fn=>async(req,res)=>{
 let identity;try{identity=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);}catch{return res.status(401).json({message:'Please log in again'});}
 try{
  if(identity.purpose||!identity.user||!Number.isSafeInteger(Number(identity.colid))||Number(identity.colid)<=0)return res.sendStatus(401);
  const actor=await User.findOne({colid:Number(identity.colid),email:identity.user}).select('colid email role').lean();
  if(!actor||/^Student$/i.test(actor.role))return res.sendStatus(403);
  if(!/^Sysadmin$/i.test(actor.role)){
   if(await require('../Models/userPageExclusion').exists({colid:actor.colid,userid:actor._id,role:actor.role,denied:path}))return res.sendStatus(403);
   if(!/^All$/i.test(actor.role)&&!await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path,access:'Allow'})&&!await require('../services/additionalAccess').hasPage(actor,path))return res.sendStatus(403);
  }
  res.set('Cache-Control','no-store');await fn(req,res,actor);
 }catch(e){res.status(e.code===11000?409:400).json({message:e.code===11000?'A matching date entry already exists. Reload and edit it.':e.message});}
};
const idsOf=body=>{if(!Array.isArray(body.ids)||!body.ids.length||body.ids.length>2000||body.ids.some(id=>!mongoose.isValidObjectId(id)))throw Error('Select valid date entries');return [...new Set(body.ids)];};
router.get('/options',wrap(async(req,res,a)=>{
 const [programs,semesters,linked]=await Promise.all([Programs.find({colid:a.colid}).select('year program programcode institution').sort({program:1}).lean(),require('../Models/semestermasterds').distinct('semester',{colid:a.colid}),require('../Models/feeconfigurationnewds').Semester.find({colid:a.colid}).select('academicyear programcode semester').lean()]);
 res.json({programs,years:[...new Set(programs.map(p=>p.year).filter(Boolean))].sort().reverse(),semesters:semesters.filter(Boolean).map(String).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})),linked});
}));
router.get('/rows',wrap(async(req,res,a)=>{
 const filter={colid:a.colid};if(text(req.query.academicyear))filter.academicyear=text(req.query.academicyear);
 res.json(await Dates.find(filter).sort({academicyear:-1,program:1,semester:1}).lean());
}));
router.post('/save',wrap(async(req,res,a)=>{
 const data=payload(req.body),programs=await Programs.find({colid:a.colid,year:data.academicyear,programcode:{$in:data.programs}}).select('program programcode').lean();
 const names=new Map(programs.map(p=>[p.programcode,p.program]));if(data.programs.some(c=>!names.get(c)))throw Error('Select programs from Program master for this academic year');
 const [master,linked]=await Promise.all([require('../Models/semestermasterds').distinct('semester',{colid:a.colid}),require('../Models/feeconfigurationnewds').Semester.find({colid:a.colid,academicyear:data.academicyear,programcode:{$in:data.programs}}).select('programcode semester').lean()]);
 const allowed=new Set([...master.map(String),...linked.map(r=>r.semester)]);if(data.semesters.some(s=>!allowed.has(s)))throw Error('Select semesters from Semester master or Program semester');
 if(req.body.id){
  if(!mongoose.isValidObjectId(req.body.id)||data.programs.length!==1||data.semesters.length!==1||!Number.isInteger(req.body.revision))throw Error('Select one valid date entry to edit');
  const row=await Dates.findOneAndUpdate({_id:req.body.id,colid:a.colid,revision:req.body.revision},{$set:{academicyear:data.academicyear,program:names.get(data.programs[0]),programcode:data.programs[0],semester:data.semesters[0],duedate:data.duedate,user:a.email},$inc:{revision:1},$unset:{appliedat:1,appliedby:1,matched:1,modified:1}},{new:true,runValidators:true}).lean();
  if(!row)throw Error('Date entry changed or was removed. Reload before editing');return res.json({message:'Date entry saved. Select it and Apply to update ledger items.'});
 }
 const operations=data.programs.flatMap(programcode=>data.semesters.map(semester=>({updateOne:{filter:scope(a.colid,{...data,programcode,semester}),update:{$set:{program:names.get(programcode),duedate:data.duedate,user:a.email},$inc:{revision:1},$unset:{appliedat:1,appliedby:1,matched:1,modified:1}},upsert:true}})));
 const session=await mongoose.startSession();try{await session.withTransaction(()=>Dates.bulkWrite(operations,{session}));}finally{await session.endSession();}
 res.json({message:`${operations.length} date entries saved. Select entries and Apply to update ledger items.`});
}));
async function selectedRows(a,body,session){
 const ids=idsOf(body),query=Dates.find({_id:{$in:ids},colid:a.colid});if(session)query.session(session);const rows=await query.lean();
 if(rows.length!==ids.length)throw Error('Some selected date entries are unavailable. Reload');
 if(!body.revisions||rows.some(r=>body.revisions[String(r._id)]!==r.revision))throw Error('Selected dates changed since loading. Reload and select again');
 return rows;
}
router.post('/preview',wrap(async(req,res,a)=>{
 const rows=await selectedRows(a,req.body),details=[];
 for(const row of rows){const counts=await Ledger.aggregate([{$match:scope(a.colid,row)},{$group:{_id:'$regno',items:{$sum:1}}},{$group:{_id:null,items:{$sum:'$items'},students:{$sum:{$cond:[{$and:[{$ne:['$_id',null]},{$ne:['$_id','']}]},1,0]}}}}]);details.push({_id:row._id,academicyear:row.academicyear,program:row.program,programcode:row.programcode,semester:row.semester,duedate:row.duedate,items:counts[0]?.items||0,students:counts[0]?.students||0});}
 res.json(details);
}));
router.post('/apply',wrap(async(req,res,a)=>{
 const session=await mongoose.startSession();let matched=0,modified=0;
 try{await session.withTransaction(async()=>{
  matched=0;modified=0;const rows=await selectedRows(a,req.body,session);
  for(const row of rows){
   const result=await Ledger.updateMany(scope(a.colid,row),{$set:{duedate:row.duedate}},{session,runValidators:true});
   const changed=await Dates.updateOne({_id:row._id,colid:a.colid,revision:row.revision},{$set:{appliedat:new Date(),appliedby:a.email,matched:result.matchedCount,modified:result.modifiedCount},$inc:{revision:1}},{session});
   if(!changed.matchedCount)throw Error('A date entry changed while applying. Reload and try again');
   matched+=result.matchedCount;modified+=result.modifiedCount;
  }
 });}finally{await session.endSession();}
 res.json({matched,modified,message:`${modified} ledger fee items updated (${matched} matching items). Only due dates were changed.`});
}));
router.post('/delete',wrap(async(req,res,a)=>{
 const ids=idsOf(req.body);const result=await Dates.deleteMany({_id:{$in:ids},colid:a.colid});res.json({message:`${result.deletedCount} date entries deleted. Ledger dates were not changed.`});
}));
module.exports=router;

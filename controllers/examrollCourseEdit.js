const router=require('express').Router(),jwt=require('jsonwebtoken'),mongoose=require('mongoose');
const Roll=require('../Models/conductexamrollds'),User=require('../Models/user');
const Audit=require('../Models/examrollcoursechangeauditds');
const text=value=>String(value??'').trim();
const fields=['academicyear','exam','examcode','program','programcode','course','coursecode'];
function selection(body,required=false){const result={};for(const field of fields){if(required&&!text(body[field]))throw Error('Select academic year, exam, program and course');if(text(body[field]))result[field]=text(body[field]);}return result;}
router.use(async(req,res,next)=>{try{
 const identity=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);
 if(identity.purpose||!identity.user||!Number.isSafeInteger(Number(identity.colid))||Number(identity.colid)<=0)throw Error('Invalid identity');
 const actor=await User.findOne({colid:Number(identity.colid),email:identity.user,role:{$not:/^Student$/i}}).select('colid role email name').lean();
 if(!actor)return res.status(403).json({message:'Staff login required'});
 const path='/examroll-edit',excluded=await require('../Models/userPageExclusion').exists({colid:actor.colid,userid:actor._id,role:actor.role,denied:path});
 if(!/^Sysadmin$/i.test(actor.role)&&(excluded||!/^All$/i.test(actor.role)&&!await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path,access:'Allow'})&&!await require('../services/additionalAccess').hasPage(actor,path)))return res.status(403).json({message:'Examroll edit access required'});
 req.actor=actor;next();
}catch{res.status(401).json({message:'Please log in again'});}});
const handle=fn=>async(req,res)=>{try{await fn(req,res);}catch(error){res.status(400).json({message:error.message});}};
router.get('/record/:id',handle(async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({message:'Invalid examroll record'});
 const row=await Roll.findOne({_id:req.params.id,colid:req.actor.colid}).lean();
 if(!row)return res.status(404).json({message:'Examroll record not found'});
 res.json({row});
}));
router.get('/row-options',handle(async(req,res)=>{
 const colid=req.actor.colid;
 const [exams,programs,courses,regulations,semesters]=await Promise.all([
  require('../Models/conductexamds').find({colid}).select('academicyear examname examcode').lean(),
  require('../Models/mprograms').find({colid}).select('year program programcode').lean(),
  require('../Models/regulationcoursemapds').find({colid}).select('course coursecode coursemastercode subject').lean(),
  require('../Models/regulationmasterds').distinct('regulation',{colid}),require('../Models/semestermasterds').distinct('semester',{colid})
 ]);
 const unique=values=>[...new Set(values.filter(v=>v!==undefined&&v!==null&&String(v).trim()).map(String))].sort();
 res.json({fields:require('../services/examrollRowEdit').fields,options:{academicyear:unique([...exams.map(r=>r.academicyear),...programs.map(r=>r.year)]),exam:unique(exams.map(r=>r.examname)),examcode:unique(exams.map(r=>r.examcode)),program:unique(programs.map(r=>r.program)),programcode:unique(programs.map(r=>r.programcode)),regulation:unique(regulations),semester:unique(semesters),...Object.fromEntries(['course','coursecode','coursemastercode','subject'].map(key=>[key,unique(courses.map(r=>r[key]))]))}});
}));
router.post('/record/:id',handle(async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.id))return res.status(400).json({message:'Invalid examroll record'});
 const {values,previous}=require('../services/examrollRowEdit').patch(req.body);
 // Match original values only for edited fields, preserving concurrent unrelated changes.
 const row=await Roll.findOneAndUpdate({_id:req.params.id,colid:req.actor.colid,...previous},{$set:{...values,user:req.actor.email}},{new:true,runValidators:true}).lean();
 if(!row){const exists=await Roll.exists({_id:req.params.id,colid:req.actor.colid});return res.status(exists?409:404).json({message:exists?'One of the edited fields changed since you loaded this record. Reload before saving.':'Examroll record not found'});}
 res.json({row,message:'Changed fields saved'});
}));
router.get('/options',handle(async(req,res)=>{
 const selected=selection(req.query),rows=await Roll.aggregate([{$match:{...selected,colid:req.actor.colid}},{$group:{_id:Object.fromEntries(fields.map(field=>[field,`$${field}`]))}},{$sort:{'_id.academicyear':-1,'_id.exam':1,'_id.program':1,'_id.course':1}}]);
 res.json({rows:rows.map(row=>({...row._id,_id:JSON.stringify(row._id)}))});
}));
router.post('/rename',handle(async(req,res)=>{
 const selected=selection(req.body,true),newcourse=text(req.body.newcourse),newcoursecode=text(req.body.newcoursecode);
 if(!newcourse||!newcoursecode||newcourse.length>500||newcoursecode.length>100)throw Error('Enter a new course name (up to 500 characters) and code (up to 100 characters)');
 if(newcourse===selected.course&&newcoursecode===selected.coursecode)throw Error('Enter a different course name or course code');
 const filter={...selected,colid:req.actor.colid},session=await mongoose.startSession();let result;
 try{await session.withTransaction(async()=>{
  result=await Roll.updateMany(filter,{$set:{course:newcourse,coursecode:newcoursecode}},{session,runValidators:true});
  if(!result.matchedCount)throw Error('No matching examroll entries remain. Refresh your selections.');
  await Audit.create([{colid:req.actor.colid,actor:req.actor.email,selection:selected,newcourse,newcoursecode,matched:result.matchedCount,modified:result.modifiedCount}],{session});
 });}finally{await session.endSession();}
 res.json({matched:result.matchedCount,modified:result.modifiedCount,message:`${result.modifiedCount} examroll entries updated`});
}));
router.post('/classification',handle(async(req,res)=>{
 const selected={};
 for(const field of fields.slice(0,5)){
  if(!text(req.body[field]))throw Error('Select academic year, exam and program');
  selected[field]=text(req.body[field]);
 }
 const courses=req.body.courses,chosen=req.body.fields,value=req.body.value;
 if(!Array.isArray(courses)||!courses.length||courses.some(row=>!text(row?.course)||!text(row?.coursecode)))throw Error('Select one or more courses');
 if(!Array.isArray(chosen)||!chosen.length||chosen.some(field=>!['papertype','coursetype','subjecttype'].includes(field)))throw Error('Select valid fields to update');
 if(!['Theory','Practical','Lab'].includes(value))throw Error('Select Theory, Practical or Lab');
 const courseFilters=courses.map(row=>({course:text(row.course),coursecode:text(row.coursecode)}));
 const filter={...selected,colid:req.actor.colid,$or:courseFilters},session=await mongoose.startSession();let result;
 try{await session.withTransaction(async()=>{
  result=await Roll.updateMany(filter,{$set:Object.fromEntries(chosen.map(field=>[field,value]))},{session,runValidators:true});
  if(!result.matchedCount)throw Error('No matching examroll entries remain. Refresh your selections.');
  await Audit.create([{colid:req.actor.colid,actor:req.actor.email,operation:'classification',selection:selected,courses:courseFilters,classificationfields:chosen,classificationvalue:value,matched:result.matchedCount,modified:result.modifiedCount}],{session});
 });}finally{await session.endSession();}
 res.json({matched:result.matchedCount,modified:result.modifiedCount,message:`${result.modifiedCount} of ${result.matchedCount} matching examroll entries updated`});
}));
router._test={selection};
module.exports=router;

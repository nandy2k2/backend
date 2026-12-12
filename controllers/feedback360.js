const router=require('express').Router(),mongoose=require('mongoose'),jwt=require('jsonwebtoken');
const {Form,Response}=require('../Models/feedback360ds');
const User=require('../Models/user'),Menu=require('../Models/menuaccessds'),Hierarchy=require('../Models/organizationhierarchyds');
const Workload=require('../Models/workloadassignmentds'),Courses=require('../Models/regulationcoursemapds'),Enrollment=require('../Models/nepclassenrollmentds');
const logic=require('../services/feedback360'),{text,domains}=logic;
const paths={master:'/feedback-360-master',questions:'/feedback-360-questionnaire',report:'/feedback-360-comparison',Self:'/feedback-360-self',Peer:'/feedback-360-peer',Manager:'/feedback-360-manager',Reportee:'/feedback-360-reportee',Students:'/student-feedback-360'};
const exact=v=>new RegExp('^'+text(v).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$','i');
const projection='name email role department designation institution program programcode academicyear semester regulation regno';
const roleModel=()=>mongoose.models.usermanagementrole||mongoose.model('usermanagementrole',new mongoose.Schema({colid:Number,name:String,description:String},{timestamps:true}));
const validId=id=>{if(!mongoose.isValidObjectId(id))throw Error('Select a valid record');return id;};
const wrap=(mode,fn)=>async(req,res)=>{
 let identity;try{identity=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);}catch{return res.status(401).json({message:'Please log in again'});}
 try{
  if(identity.purpose||!identity.user||!Number.isSafeInteger(Number(identity.colid))||Number(identity.colid)<=0)return res.sendStatus(401);
  const a=await User.findOne({colid:Number(identity.colid),email:exact(identity.user)}).select(projection+' colid').lean();
  if(!a)return res.sendStatus(401);
  const student=/^Student$/i.test(a.role);
  if(student!==(mode==='Students'))return res.sendStatus(403);
  const path=paths[mode];
  if(!student&&!/^Sysadmin$/i.test(a.role)){
   if(await require('../Models/userPageExclusion').exists({colid:a.colid,userid:a._id,role:a.role,denied:path}))return res.sendStatus(403);
   if(!/^All$/i.test(a.role)&&!await Menu.exists({colid:a.colid,role:a.role,path,access:'Allow'})&&!await require('../services/additionalAccess').hasPage(a,path))return res.sendStatus(403);
  }
  res.set('Cache-Control','no-store');await fn(req,res,a);
 }catch(e){res.status(e.code===11000?409:400).json({message:e.code===11000?'You have already submitted feedback for this person. Another submission is not allowed.':e.message});}
};
async function getForm(a,id,active=false){const f=await Form.findOne({_id:validId(id),colid:a.colid,...(active?{active:'Yes'}:{})}).lean();if(!f)throw Error('Feedback is unavailable');return f;}
router.get('/setup',wrap('master',async(req,res,a)=>{
 const [forms,roles,years]=await Promise.all([Form.find({colid:a.colid}).sort({createdAt:-1}).lean(),roleModel().find({colid:a.colid}).sort({name:1}).lean(),require('../Models/mprograms').distinct('year',{colid:a.colid})]);
 res.json({forms,roles:roles.map(r=>r.name),years:[...new Set([...years,...await User.distinct('academicyear',{colid:a.colid})].filter(Boolean))].sort().reverse()});
}));
router.post('/forms',wrap('master',async(req,res,a)=>{
 const {id}=req.body,values={academicyear:text(req.body.academicyear),feedback:text(req.body.feedback),role:text(req.body.role),active:req.body.active};
 if(!values.academicyear||values.academicyear.length>80||!values.feedback||values.feedback.length>200||!['Yes','No'].includes(values.active)||!await roleModel().exists({colid:a.colid,name:values.role}))throw Error('Select academic year, feedback name (up to 200 characters), role from Role list and active status');
 if(!id)return res.json(await Form.create({...values,colid:a.colid,user:a.email}));
 const old=await getForm(a,id);
 if(old.responses&&['academicyear','role','feedback'].some(k=>old[k]!==values[k]))throw Error('Responses exist. Only active status can be changed; create a new feedback for a different scope.');
 const row=await Form.findOneAndUpdate({_id:id,colid:a.colid,revision:old.revision,responses:old.responses},{$set:{...values,user:a.email},$inc:{revision:1}},{new:true,runValidators:true}).lean();
 if(!row)throw Error('Feedback changed. Reload before saving');res.json(row);
}));
router.post('/delete',wrap('master',async(req,res,a)=>{
 const ids=req.body.ids;if(!Array.isArray(ids)||!ids.length||ids.length>500)throw Error('Select feedback records');ids.forEach(validId);
 // A response transaction writes this same form, preventing deletion during submission.
 const session=await mongoose.startSession();let deleted=0;
 try{await session.withTransaction(async()=>{const forms=await Form.find({_id:{$in:ids},colid:a.colid}).session(session).lean();if(forms.length!==new Set(ids).size||forms.some(f=>f.responses))throw Error('Only feedback with no responses can be deleted');const result=await Form.deleteMany({_id:{$in:ids},colid:a.colid,responses:0},{session});deleted=result.deletedCount;});}finally{await session.endSession();}
 res.json({message:`${deleted} feedback records deleted`});
}));
router.get('/questionnaires',wrap('questions',async(req,res,a)=>res.json(await Form.find({colid:a.colid,active:'Yes'}).sort({feedback:1}).lean())));
router.post('/questionnaires',wrap('questions',async(req,res,a)=>{
 const domain=req.body.domain;if(!domains.includes(domain))throw Error('Select a stakeholder');const sections=logic.sections(req.body.sections);
 const row=await Form.findOneAndUpdate({_id:validId(req.body.id),colid:a.colid,active:'Yes',lockedDomains:{$ne:domain},revision:req.body.revision},{$set:{['questionnaires.'+domain]:sections,user:a.email},$inc:{revision:1}},{new:true,runValidators:true}).lean();
 if(!row)throw Error('This stakeholder has responses or the feedback changed since loading. Reload before editing');res.json(row);
}));
router.post('/ai',wrap('questions',async(req,res,a)=>{
 const f=await getForm(a,req.body.id,true);if(!domains.includes(req.body.domain))throw Error('Select a stakeholder');
 if(!['Gemini','OpenAI','Claude','Ollama'].includes(req.body.provider)||!text(req.body.model))throw Error('Select an AI provider and model');
 const result=await require('./aiimagefieldextractionctlrds').generateStructuredText({colid:a.colid,provider:req.body.provider,model:text(req.body.model).slice(0,160),prompt:`Generate a 360 degree feedback questionnaire for ${f.role}, stakeholder ${req.body.domain}, feedback ${f.feedback}. Every question is rated 1 to 5 stars (1 lowest, 5 highest). Return JSON {"sections":[{"title":"...","questions":[{"question":"..."}]}]}. Maximum 4 sections and 6 questions per section. Additional prompt: ${text(req.body.prompt).slice(0,6000)}`});
 res.json(logic.sections(result.sections));
}));
async function studentAssignments(a,year){
 if(!a.programcode||!a.regulation||!a.regno)return [];
 const scope={colid:a.colid,academicyear:year};
 const enrolled=await Enrollment.find({...scope,regno:a.regno,status:/^Approved$/i}).lean();
 const context=c=>Object.fromEntries(['regulation','programcode','semester','coursecode'].map(k=>[k,c[k]]));
 const courses=await Courses.find({...scope,status:{$ne:'Inactive'},$or:[{regulation:a.regulation,programcode:a.programcode},...enrolled.map(context)]}).lean();
 const allowed=logic.studentCourses(courses,enrolled,a);
 if(!allowed.length)return [];
 const workloads=await Workload.find({...scope,status:{$ne:'Inactive'},$or:allowed.map(context)}).lean();
 const faculties=await User.find({colid:a.colid,email:{$in:workloads.map(w=>exact(w.facultyemail))},role:{$not:/^Student$/i}}).select(projection).lean();
 return workloads.flatMap(w=>{const u=faculties.find(u=>u.email.toLowerCase()===w.facultyemail.toLowerCase());const c=allowed.find(c=>logic.courseKey(c)===logic.courseKey(w));return u&&c?[{...w,assignmentid:String(w._id),coursekey:logic.courseKey(w),targetid:String(u._id),target:u.name,targetrole:u.role,deliverytype:c.deliverytype||'Compulsory'}]:[];});
}
async function eligible(a,f,domain){
 if(domain==='Students')return studentAssignments(a,f.academicyear).then(rows=>rows.filter(r=>r.targetrole.toLowerCase()===f.role.toLowerCase()));
 let filter={colid:a.colid,role:exact(f.role)};
 if(domain==='Self')filter._id=a._id;
 if(domain==='Peer'){if(a.role.toLowerCase()!==f.role.toLowerCase())return [];filter._id={$ne:a._id};}
 if(domain==='Manager'||domain==='Reportee'){
  // Domain identifies the respondent's relationship to the person being rated.
  const manager=domain==='Reportee';
  const links=await Hierarchy.find({colid:a.colid,status:'Active',[manager?'employeeemail':'manageremail']:exact(a.email)}).lean();
  filter.email={$in:links.map(r=>exact(r[manager?'manageremail':'employeeemail']))};filter._id={$ne:a._id};
 }
 return (await User.find(filter).select(projection).sort({name:1}).lean()).map(u=>({...u,targetid:String(u._id),target:u.name}));
}
for(const domain of domains){
 router.get('/fill/'+domain,wrap(domain,async(req,res,a)=>{
  if(!req.query.id){const filter={colid:a.colid,active:'Yes'};if(domain==='Self'||domain==='Peer')filter.role=exact(a.role);return res.json({forms:await Form.find(filter).select('academicyear feedback role').sort({feedback:1}).lean()});}
  const form=await getForm(a,req.query.id,true),targets=await eligible(a,form,domain);
  const done=await Response.find({colid:a.colid,feedbackid:form._id,respondentid:a._id}).select('targetid domain createdAt').lean();
  res.json({form,targets,completed:done});
 }));
 router.post('/fill/'+domain,wrap(domain,async(req,res,a)=>{
  const f=await getForm(a,req.body.id,true),targets=await eligible(a,f,domain);
  const target=targets.find(u=>u.targetid===req.body.targetid&&(domain!=='Students'||u.assignmentid===req.body.assignmentid));
  if(!target)throw Error('This person is not available for your selected stakeholder or course allocation');
  const sections=f.questionnaires?.[domain];if(!sections?.length)throw Error('Questionnaire has not been configured');
  const answers=logic.answers(sections,req.body.answers),average=answers.reduce((n,q)=>n+q.score,0)/answers.length;
  const session=await mongoose.startSession();
  try{await session.withTransaction(async()=>{
   const result=await Form.updateOne({_id:f._id,colid:a.colid,revision:f.revision,active:'Yes'},{$inc:{responses:1},$addToSet:{lockedDomains:domain}},{session});if(!result.matchedCount)throw Error('Feedback changed. Reload the questionnaire');
   await Response.create([{colid:a.colid,feedbackid:f._id,academicyear:f.academicyear,feedback:f.feedback,role:f.role,domain,respondentid:a._id,respondent:a.name,respondentemail:a.email,targetid:target.targetid,target:target.target,targetemail:target.email||target.facultyemail,...Object.fromEntries(['program','programcode','semester','course','coursecode'].map(k=>[k,domain==='Students'?target[k]:undefined])),answers,average}],{session});
  });}finally{await session.endSession();}
  res.status(201).json({message:'Feedback submitted. It cannot be submitted again for this person.'});
 }));
}
router.get('/reports/options',wrap('report',async(req,res,a)=>res.json(await Form.find({colid:a.colid}).select('academicyear feedback role').sort({feedback:1}).lean())));
router.get('/reports',wrap('report',async(req,res,a)=>{
 const f=await getForm(a,req.query.id),[users,responses]=await Promise.all([User.find({colid:a.colid,role:exact(f.role)}).select(projection).sort({name:1}).lean(),Response.find({colid:a.colid,feedbackid:f._id}).select('targetid domain average').lean()]);
 res.json({form:f,rows:logic.summarize(users,responses),institution:await require('../Models/insdetails').findOne({colid:a.colid}).lean()});
}));
router.get('/reports/details',wrap('report',async(req,res,a)=>{
 const f=await getForm(a,req.query.id);if(!domains.includes(req.query.domain))throw Error('Select a stakeholder');validId(req.query.targetid);
 const rows=await Response.find({colid:a.colid,feedbackid:f._id,targetid:req.query.targetid,domain:req.query.domain}).select('-respondent -respondentemail -respondentid').sort({createdAt:-1}).lean();res.json(rows);
}));
module.exports=router;

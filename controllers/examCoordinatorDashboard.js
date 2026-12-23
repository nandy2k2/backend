const router=require('express').Router(),jwt=require('jsonwebtoken'),mongoose=require('mongoose');
const Assignment=require('../Models/conductexamcoordinatords'),logic=require('../services/examCoordinatorDashboard');
const Marks=require('../Models/examinationmodel2marksds'),Component=require('../Models/exammodel2componentmarksds'),Allocation=require('../Models/conductexamcomponentallocationds');
const Template=require('../Models/exammodel2gradingtemplateds'),Log=require('../Models/examcoordinatorprocessinglogds'),legacy=require('./examinationmodel2ctlrds');
const models={exams:require('../Models/conductexamds'),courses:require('../Models/conductexamcourseds'),roll:require('../Models/conductexamrollds'),forms:require('../Models/conductexamformsubmissionds'),fees:require('../Models/conductexamfeeds'),fines:require('../Models/conductexamfineds'),marks:Marks,components:Component};
const page='/exam-coordinator-dashboard',exact=v=>new RegExp('^'+logic.text(v).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$','i');
// Dashboard 1 and Dashboard 2 share these APIs: access to either page is enough.
const pages=[page,'/exam-coordinator-dashboard-2'];
async function pageAccess(actor){for(const path of pages){if(!/^Sysadmin$/i.test(actor.role)&&await require('../Models/userPageExclusion').exists({colid:actor.colid,userid:actor._id,role:actor.role,denied:path}))continue;if(/^(All|Sysadmin)$/i.test(actor.role)||await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path,access:'Allow'})||await require('../services/additionalAccess').hasPage(actor,path))return true;}return false;}
router.use(async(req,res,next)=>{try{const token=jwt.verify((req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);if(token.purpose)return res.sendStatus(401);const actor=await require('../services/linkedInstitutionSession').actor(token);if(!actor||/^Student$/i.test(actor.role))return res.sendStatus(403);if(!await pageAccess(actor))return res.sendStatus(403);req.actor=actor;res.set('Cache-Control','no-store');next();}catch{res.status(401).json({message:'Please log in again'});}});
const wrap=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){res.status(e.status||400).json({message:e.message});}};
const oid=v=>{if(typeof v!=='string'||!mongoose.isValidObjectId(v))throw Error('Invalid record');return v;};
const assignment=async(req)=>{const a=await Assignment.findOne({_id:oid(req.body?.assignmentid||req.query?.assignmentid),colid:req.actor.colid,facultyemail:exact(req.actor.email),status:/^Active$/i}).lean();if(!a)throw Object.assign(Error('This program is not actively assigned to you'),{status:403});return a;};
const scoped=(a,colid,examcode)=>({colid,...logic.context(a),...(examcode?{examcode}:{})});
async function sources(a,colid){
  const q=scoped(a,colid),fields={courses:'exam examcode semester course coursecode coursetype examdate examslot',roll:'exam examcode semester coursecode regno paymentstatus shortbarcode',forms:'exam examcode status',marks:'exam examcode semester coursecode regno status',fees:'examcode semester coursecode status',components:'examcode',fines:'examcode startdate enddate'};
  const result={};for(const [key,Model]of Object.entries(models)){
    const filter=key==='exams'?{colid,academicyear:a.academicyear}:key==='fines'?{colid,academicyear:a.academicyear,programcode:a.programcode}:q;
    result[key]=await Model.find(filter).select(key==='exams'?'examname examcode programcode regulation type':fields[key]).lean();
  }return result;
}
async function examScope(req){const a=await assignment(req),code=logic.text(req.body?.examcode||req.query.examcode);if(!code)throw Error('Select an exam card');const filter=scoped(a,req.actor.colid,code),master=await models.exams.findOne({colid:filter.colid,academicyear:a.academicyear,examcode:code}).select('examname type programcode regulation').lean();let linked=master&&master.programcode===a.programcode&&(!master.regulation||master.regulation===a.regulation);for(const kind of ['courses','roll','forms','marks']){if(linked)break;linked=await models[kind].exists(filter);}if(!linked)throw Object.assign(Error('This exam is not linked to your assigned program'),{status:403});return {a,exam:{examcode:code,exam:master?.examname||code,type:master?.type||'Regular'},filter};}
const byCode=(source,code)=>Object.fromEntries(Object.entries(source).map(([key,rows])=>[key,rows.filter(r=>r.examcode===code)]));
router.get('/',wrap(async(req,res)=>{
  const assignments=await Assignment.find({colid:req.actor.colid,facultyemail:exact(req.actor.email),status:/^Active$/i}).sort({academicyear:-1,program:1,regulation:1}).lean();const data=[];
  for(const a of assignments){const codes=new Set();for(const kind of ['courses','roll','forms','marks'])for(const code of await models[kind].distinct('examcode',scoped(a,req.actor.colid)))if(code)codes.add(code);const masters=await models.exams.find({colid:req.actor.colid,academicyear:a.academicyear}).select('examname examcode programcode regulation type').lean();data.push({_id:a._id,...logic.context(a),program:a.program,exams:logic.exams(a,{courses:[...codes].map(examcode=>({examcode})),exams:masters}).length});}res.json({data});
}));
router.get('/v2/programs',wrap(async(req,res)=>{
  const colid=req.actor.colid,assignments=await Assignment.find({colid,facultyemail:exact(req.actor.email),status:/^Active$/i}).sort({academicyear:-1,program:1,regulation:1}).lean(),masters=new Map(),years=[];
  for(const a of assignments){
    if(!masters.has(a.academicyear))masters.set(a.academicyear,await models.exams.find({colid,academicyear:a.academicyear}).select('examname examcode programcode regulation type').lean());
    const codes=new Set();for(const kind of ['courses','roll','forms','marks'])for(const code of await models[kind].distinct('examcode',scoped(a,colid)))if(code)codes.add(code);
    years.push({a,exams:logic.exams(a,{courses:[...codes].map(examcode=>({examcode})),exams:masters.get(a.academicyear)})});
  }
  res.json({programs:logic.programs(years)});
}));
router.get('/program',wrap(async(req,res)=>{const a=await assignment(req),source=await sources(a,req.actor.colid);res.json({assignment:a,exams:logic.exams(a,source).map(exam=>({...exam,summary:logic.overview(byCode(source,exam.examcode))}))});}));
router.get('/details',wrap(async(req,res)=>{
  const {a,exam,filter}=await examScope(req),kind=req.query.kind;if(!['roll','forms','courses','timetable','fees','fines','components','barcode','students'].includes(kind))throw Error('Invalid report category');
  const Model=kind==='timetable'?models.courses:['barcode','students'].includes(kind)?models.roll:models[kind],q=kind==='fines'?{colid:filter.colid,academicyear:filter.academicyear,programcode:filter.programcode,examcode:filter.examcode}:filter;
  let rows=await Model.find(q).select(kind==='forms'?'-data -documents':kind==='components'?'-approvalhistory':undefined).lean();if(kind==='students')rows=logic.students(rows);res.json({assignment:a,exam,rows,definitions:kind==='forms'?await require('../Models/conductexamformds').find({colid:filter.colid,academicyear:filter.academicyear,programcode:filter.programcode,examcode:filter.examcode}).lean():[],payments:kind==='fees'?await models.roll.find(filter).lean():[]});
}));
router.get('/marks',wrap(async(req,res)=>{const {a,exam,filter}=await examScope(req);res.json({assignment:a,exam,rows:await Marks.find(filter).sort({semester:1,coursecode:1,regno:1,attempt:1}).lean(),templates:await Template.find({colid:filter.colid,academicyear:filter.academicyear,status:/^Active$/i}).select('academicyear templatedescription').lean()});}));
const entry=require('../services/examCoordinatorEntry'),CourseMap=require('../Models/regulationcoursemapds'),User=require('../Models/user');
router.get('/entry-options',wrap(async(req,res)=>{
  const {a,exam,filter}=await examScope(req),kind=req.query.kind,definition=entry.get(kind);
  const courseModel=kind==='courses'?CourseMap:models.courses,courseFilter=kind==='courses'?scoped(a,filter.colid):filter;
  res.json({assignment:a,exam,definition,courses:definition.course?await courseModel.find(courseFilter).select('semester course coursecode type subject coursetype coursemastercode deliverytype').sort({semester:1,course:1}).lean():[]});
}));
router.get('/entry-students',wrap(async(req,res)=>{
  const {filter}=await examScope(req),definition=entry.get(req.query.kind),term=logic.text(req.query.search);if(!definition.student&&!definition.roll)throw Error('Invalid student selector');
  if(term.length<2)return res.json({rows:[]});if(term.length>100)throw Error('Search text is too long');const match=new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i');
  const Model=definition.roll?models.roll:User,q=definition.roll?filter:{colid:filter.colid,academicyear:filter.academicyear,regulation:filter.regulation,programcode:filter.programcode,role:'Student'};
  res.json({rows:await Model.find({...q,$or:[{regno:match},{[definition.roll?'student':'name']:match}]}).select(definition.roll?'student regno semester course coursecode':'name regno semester').sort({regno:1}).limit(50).lean()});
}));
router.post('/entry',wrap(async(req,res)=>{
  const {a,exam,filter}=await examScope(req),kind=req.body.kind,definition=entry.get(kind),draft=entry.values(kind,req.body.draft),payload={...filter,program:a.program,exam:exam.exam,user:req.actor.email,...draft};
  if(definition.course){
    const Model=kind==='courses'?CourseMap:models.courses,q=kind==='courses'?scoped(a,filter.colid):filter;
    const course=await Model.findOne({...q,_id:entry.id(req.body.courseid)}).lean();if(!course)throw Error('This course is not in the selected context');
    Object.assign(payload,entry.pick(course,['semester','course','coursecode','type','subject','coursetype','deliverytype','coursemastercode']));
    if(kind==='timetable'){await models.courses.updateOne({...filter,_id:course._id},{$set:entry.pick(payload,['examdate','examslot','batch','fees','user'])},{runValidators:true});return res.json({message:'Timetable saved',id:course._id});}
  }
  if(definition.student||definition.roll){
    const Model=definition.roll?models.roll:User,q=definition.roll?filter:{colid:filter.colid,academicyear:filter.academicyear,regulation:filter.regulation,programcode:filter.programcode,role:'Student'};
    const student=await Model.findOne({...q,_id:entry.id(req.body.studentid)}).lean();if(!student||!student.regno)throw Error('Select a student from this context with an enrollment number');
    if(definition.student&&String(student.semester)!==String(payload.semester))throw Error('Student semester does not match the selected course');
    Object.assign(payload,entry.pick(student,['regno','email','phone','section']),{student:student.student||student.name});
    if(definition.roll)Object.assign(payload,entry.pick(student,['semester','course','coursecode']),{examrollno:String(student._id)});
  }
  if(kind==='roll')Object.assign(payload,{paymentstatus:'Unlinked',fees:'No',admitcardeligible:'No'});
  if(kind==='components')Object.assign(payload,{submissionstatus:'Draft',approvalstatus:'Draft'});
  const safe=kind==='marks'?legacy.coordinatorMath.payloadFrom({...payload,type:exam.type==='Supplementary'?'Supplementary':'Regular',attempt:payload.attempt||1,overalltotalmarks:(payload.theorymarks||0)+(payload.practicaltotal||0),overallobtained:(payload.theoryobtained||0)+(payload.practicalmarks||0)}):payload;
  try{const row=await models[kind].create(safe);res.json({message:'Entry saved',id:row._id});}catch(e){if(e.code===11000)throw Error('This entry already exists. No existing record was changed.');throw e;}
}));
require('./examFormDesign')(router,{examScope,oid});
async function interimPreview(filter,body={}){
  let scopedFilter=filter;
  if(body.groups){
    if(!Array.isArray(body.groups)||!body.groups.length||body.groups.length>100||new Set(body.groups.map(g=>g.key)).size!==body.groups.length)throw Error('Select unique interim groups');
    const targets=body.groups.map(group=>{const key=JSON.parse(group.key);if(!Array.isArray(key)||key.length!==3||key.some(v=>typeof v!=='string'||!v||v.length>300))throw Error('Invalid interim group');return {semester:key[0],coursecode:key[1],regno:key[2]};});
    scopedFilter={...filter,$or:targets};
  }
  const [rows,allocations]=await Promise.all([Component.find(scopedFilter).lean(),Allocation.find({...scopedFilter,status:{$nin:['Cancelled','Inactive']}}).lean()]);
  let groups=logic.interim(rows,allocations);
  if(body.ids?.length||['Pass','Fail'].includes(body.result)){
    if(!Array.isArray(body.ids||[])||(body.ids||[]).length>10000)throw Error('Invalid marks selection');(body.ids||[]).forEach(oid);
    const matching=await Marks.find({...scopedFilter,attempt:1,...(body.ids?.length?{_id:{$in:body.ids}}:{}),...(['Pass','Fail'].includes(body.result)?{status:body.result}:{})}).select('regno semester coursecode').lean();
    const allowed=new Set(matching.map(logic.identity));groups=groups.filter(r=>allowed.has(r.key));
  }
  return groups;
}
router.post('/interim',wrap(async(req,res)=>{const {filter}=await examScope(req),rows=await interimPreview(filter,req.body);res.json({rows:rows.map(({base,...row})=>row),ready:rows.filter(r=>r.ready).length});}));
const invoke=(fn,req)=>new Promise((resolve,reject)=>{let status=200;Promise.resolve(fn(req,{status(code){status=code;return this;},json(data){if(status>=400)reject(Error(data.message||'Processing failed'));else resolve(data);}})).catch(reject);});
router.post('/process',wrap(async(req,res)=>{
  const {a,exam,filter}=await examScope(req),body=req.body,action=body.action;
  if(!['transfer','grade','percentage','final'].includes(action))throw Error('Invalid processing action');
  if(body.result&&!['All','Pass','Fail'].includes(body.result))throw Error('Invalid result filter');
  const component=body.component||'Overall';if(!['Theory','Practical','Overall','All'].includes(component))throw Error('Invalid marks component');
  if(action==='grade'&&!await Template.exists({_id:oid(body.templateid),colid:filter.colid,academicyear:filter.academicyear,status:/^Active$/i}))throw Error('Select an active grading template for this academic year');
  if(!Array.isArray(body.ids||[])||(body.ids||[]).length>(action==='transfer'?10000:200))throw Error('Invalid marks selection or batch size');(body.ids||[]).forEach(oid);
  const selected=action==='transfer'?[]:await Marks.find({...filter,...(body.ids?.length?{_id:{$in:body.ids}}:{}),...(['Pass','Fail'].includes(body.result)?{status:body.result}:{})}).select('_id overallgrade').lean();
  if(action!=='transfer'&&(!body.ids?.length||selected.length!==new Set(body.ids).size))throw Error('Select marks from the current program/exam view');
  const log=await Log.create({colid:filter.colid,assignmentid:a._id,...logic.context(a),examcode:exam.examcode,action,actorid:String(req.actor._id),actor:req.actor.email,component,templateid:body.templateid||'',recordids:action==='transfer'?[]:selected.map(r=>String(r._id)),status:'Running',startedat:new Date()});
  let updated=0;const errors=[],skipped=[];
  try{
    if(action==='transfer'){
      if(!Array.isArray(body.groups)||!body.groups.length||body.groups.length>100)throw Error('Select 1 to 100 interim groups per batch');
      const groups=await interimPreview(filter,body),pass=await require('../Models/passmarksconfigurationds').find({colid:filter.colid,...logic.context(a),status:/^Active$/i}).lean(),grade=await require('../Models/gradeconfigurationds').find({colid:filter.colid,...logic.context(a),status:/^Active$/i}).sort({frompercentage:1}).lean();
      const {percent,gradeFromRules,passStatusFromRule,payloadFrom}=legacy.coordinatorMath;
      for(const target of body.groups){try{
        const group=groups.find(r=>r.key===target.key);if(!group||!group.ready)throw Error('This interim group is missing or not ready');if(group.fingerprint!==target.fingerprint)throw Error('Interim marks changed. Preview them again before transfer');
        const base=group.base,matchingPass=pass.filter(r=>r.coursecode===base.coursecode),matchingGrade=grade.filter(r=>r.coursecode===base.coursecode&&r.semester===base.semester);
        const overall=percent(group.obtained,group.total),theoryGrade=gradeFromRules(percent(group.theoryobtained,group.theorymarks),matchingGrade),practicalGrade=gradeFromRules(percent(group.practicalmarks,group.practicaltotal),matchingGrade),overallGrade=gradeFromRules(overall,matchingGrade);
        const failed=overallGrade.grade==='F'||group.theorymarks>0&&passStatusFromRule('Theory',group.theoryobtained,group.theorymarks,matchingPass)==='Fail'||group.practicaltotal>0&&passStatusFromRule('Practical',group.practicalmarks,group.practicaltotal,matchingPass)==='Fail';
        const existing=await Marks.findOne({...filter,semester:base.semester,coursecode:base.coursecode,regno:base.regno,attempt:1}).select('abcid examrollno examseatno type examdate').lean();
        const payload=payloadFrom({...existing,...filter,exam:exam.exam,program:a.program,semester:base.semester,course:base.course,coursecode:base.coursecode,student:base.student,regno:base.regno,...group,theorygrade:theoryGrade.grade,theorygradepoint:theoryGrade.gradepoint,practicalgrade:practicalGrade.grade,practicalgradepoint:practicalGrade.gradepoint,overalltotalmarks:group.total,overallobtained:group.obtained,overallgrade:failed?'F':overallGrade.grade,overallgradepoint:failed?0:overallGrade.gradepoint,status:failed?'Fail':'Pass',attempt:1,type:existing?.type||exam.type||'Regular',user:req.actor.email,resultprocessdate:new Date().toISOString().slice(0,10)});
        const written=await Marks.findOneAndUpdate({...filter,semester:base.semester,coursecode:base.coursecode,regno:base.regno,attempt:1},{$set:payload},{new:true,upsert:true,runValidators:true,setDefaultsOnInsert:true});log.recordids.push(String(written._id));updated++;
      }catch(error){errors.push({key:target.key,message:error.code===11000?'Another record occupies this student/course/attempt identity. No record outside this regulation was changed.':error.message});}}
    }else{
      const ids=selected.filter(r=>{if(action==='final'&&!logic.text(r.overallgrade)){skipped.push({id:r._id,reason:'Overall grade is missing'});return false;}return true;}).map(r=>r._id);
      if(ids.length){const fn=action==='grade'?legacy.processGrades:action==='percentage'?legacy.processPercentages:legacy.processFinalGradeStatus;
        for(const value of component==='All'&&action!=='final'?['Theory','Practical','Overall']:[component]){const result=await invoke(fn,{body:{colid:filter.colid,academicyear:filter.academicyear,examcode:filter.examcode,programcodes:[filter.programcode],component:value,templateid:body.templateid,user:req.actor.email},examCoordinatorScope:{...filter,_id:{$in:ids}}});updated+=Number(result.updated||0);skipped.push(...(result.skipped||[]));}}
    }
    log.status=errors.length?'Completed with errors':'Completed';log.summary={updated,errors,skipped};log.completedat=new Date();await log.save();res.json({updated,errors,skipped,logid:log._id});
  }catch(error){log.status='Failed';log.summary={updated,error:error.message};log.completedat=new Date();await log.save();throw error;}
}));
router.get('/logs',wrap(async(req,res)=>{const {filter}=await examScope(req);res.json({rows:await Log.find(filter).sort({createdAt:-1}).lean()});}));
module.exports=router;
module.exports.testing={scoped,assignment,examScope,invoke};

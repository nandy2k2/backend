const router=require('express').Router(),mongoose=require('mongoose'),jwt=require('jsonwebtoken');
const {Cycle,Config,Appraisal,Increment}=require('../Models/hrappraisalds'),User=require('../Models/user'),Salary=require('../Models/hrsalstructure'),Hierarchy=require('../Models/organizationhierarchyds');
const logic=require('../services/hrAppraisalLogic'),salaryService=require('../services/hrAppraisalIncrement'),{text}=logic;
const paths={cycles:'/hr-appraisal-cycles',questions:'/hr-appraisal-questionnaire',dates:'/hr-appraisal-dates',workflow:'/hr-appraisal-workflow',self:'/hr-self-appraisal',review:'/hr-appraisal-approvals',userreport:'/hr-appraisal-user-report',report:'/hr-appraisal-report',increments:'/hr-increment-report'};
const exact=v=>new RegExp('^'+text(v).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$','i');
const projection='name email role colid institution department designation';
const id=v=>{if(!mongoose.isValidObjectId(v))throw Error('Select a valid record');return v;};
const ids=v=>{if(!Array.isArray(v)||!v.length||v.length>200||v.some(x=>!mongoose.isValidObjectId(x)))throw Error('Select 1 to 200 valid records');return [...new Set(v.map(String))];};
const tx=async fn=>{const session=await mongoose.startSession();try{return await session.withTransaction(()=>fn(session));}finally{await session.endSession();}};
async function can(a,key){if(/^Sysadmin$/i.test(a.role))return true;const p=paths[key];if(await require('../Models/userPageExclusion').exists({colid:a.colid,userid:a._id,role:a.role,denied:p}))return false;return /^All$/i.test(a.role)||await require('../Models/menuaccessds').exists({colid:a.colid,role:a.role,path:p,access:'Allow'})||await require('../services/additionalAccess').hasPage(a,p);}
const wrap=(keys,fn)=>async(req,res)=>{
 let identity;try{identity=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);}catch{return res.status(401).json({message:'Please log in again'});}
 try{
  if(identity.purpose||typeof identity.user!=='string'||!Number(identity.colid))return res.sendStatus(401);
  const login=await require('../services/linkedInstitutionSession').actor(identity);if(!login||/^Student$/i.test(login.role))return res.sendStatus(403);
  const person=await User.findOne({_id:login._id,colid:login.authenticationcolid||login.colid}).select(projection).lean();if(!person)return res.sendStatus(401);
  const a={...person,colid:login.colid,role:login.role};
  const allowed=[];for(const key of [].concat(keys))if(!(login.authenticationcolid&&Number(login.authenticationcolid)!==Number(login.colid)&&['self','review'].includes(key))&&await can(a,key))allowed.push(key);if(!allowed.length)return res.status(403).json({message:'Appraisal page access is required'});
  req.allowed=allowed;res.set('Cache-Control','no-store');await fn(req,res,a);
 }catch(e){res.status(e.code===11000?409:400).json({message:e.code===11000?'This action was already recorded or conflicts with an existing record. Refresh before continuing.':e.message});}
};
const roleModel=()=>mongoose.models.usermanagementrole||mongoose.model('usermanagementrole',new mongoose.Schema({colid:Number,name:String,description:String},{timestamps:true}));
const notify=(session,a,email,title,message,link)=>require('../Models/userinboxnotification').create([{colid:a.colid,recipient:email,title,text:message,link}],{session});
async function context(a,cycleid,role,session){let q=Cycle.findOne({_id:id(cycleid),colid:a.colid});if(session)q=q.session(session);const cycle=await q.lean();if(!cycle||!cycle.roles.includes(role))throw Error('Select a cycle and an assigned role');return cycle;}
const all=Object.keys(paths);
router.get('/setup',wrap(all,async(req,res,a)=>{
 const [cycles,roles,years,institutions,departments]=await Promise.all([Cycle.find({colid:a.colid}).sort({createdAt:-1}).lean(),roleModel().find({colid:a.colid}).select('name').sort({name:1}).lean(),User.distinct('academicyear',{colid:a.colid}),User.distinct('institution',{colid:a.colid}),User.distinct('department',{colid:a.colid})]);
 res.json({cycles,roles:roles.map(r=>r.name).filter(r=>r&&!/^Student$/i.test(r)),years:[...new Set([...years,...await require('../Models/mprograms').distinct('year',{colid:a.colid})].filter(Boolean))].sort().reverse(),institutions,departments});
}));
router.get('/users',wrap(all,async(req,res,a)=>{
 const search=text(req.query.search).slice(0,100),filter={colid:a.colid,role:{$not:/^Student$/i}};
 if(text(req.query.role))filter.role=text(req.query.role);
 if(search){const r=new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i');filter.$or=[{name:r},{email:r}];}
 res.json(await User.find(filter).select(projection).sort({name:1}).limit(60).lean());
}));
router.post('/cycles',wrap('cycles',async(req,res,a)=>{
 const b=req.body,roles=Array.isArray(b.roles)?[...new Set(b.roles.map(text).filter(Boolean))]:[];
 if(!text(b.name)||text(b.name).length>200||!text(b.academicyear)||!roles.length||roles.some(r=>/^Student$/i.test(r))||!['Yes','No'].includes(b.active))throw Error('Enter academic year, cycle name, staff roles and active status');
 if(await roleModel().countDocuments({colid:a.colid,name:{$in:roles}})!==roles.length)throw Error('Select roles from Role list');
 await tx(async session=>{
  const values={academicyear:text(b.academicyear),name:text(b.name),roles,active:b.active,user:a.email};
  if(!b.id){await Cycle.create([{...values,colid:a.colid}],{session});return;}
  const old=await Cycle.findOne({_id:id(b.id),colid:a.colid}).session(session);if(!old||old.revision!==b.revision)throw Error('Cycle changed. Reload');
  if(await Appraisal.exists({colid:a.colid,cycleid:old._id}).session(session)&&JSON.stringify([old.academicyear,old.name,[...old.roles].sort()])!==JSON.stringify([values.academicyear,values.name,[...roles].sort()]))throw Error('Appraisals exist. Only active status may change; create a new cycle for a different scope');
  Object.assign(old,values);old.revision++;await old.save({session});
 });res.json({message:'Appraisal cycle saved'});
}));
router.post('/cycles/delete',wrap('cycles',async(req,res,a)=>{
 const selected=ids(req.body.ids);await tx(async session=>{if(await Appraisal.exists({colid:a.colid,cycleid:{$in:selected}}).session(session))throw Error('Cycles with appraisals cannot be deleted');await Cycle.deleteMany({colid:a.colid,_id:{$in:selected}},{session});await Config.deleteMany({colid:a.colid,cycleid:{$in:selected}},{session});});res.json({message:'Cycles deleted'});
}));
router.get('/config',wrap(['questions','dates','workflow'],async(req,res,a)=>{await context(a,req.query.cycleid,text(req.query.role));res.json(await Config.findOne({colid:a.colid,cycleid:req.query.cycleid,role:text(req.query.role)}).lean()||{revision:0,sections:[],approvers:[],startdate:'',enddate:''});}));
for(const mode of ['questions','dates','workflow'])router.post('/config/'+mode,wrap(mode,async(req,res,a)=>{
 const b=req.body,role=text(b.role);await context(a,b.cycleid,role);let change;
 if(mode==='questions')change={sections:logic.sections(b.sections)};
 if(mode==='dates'){logic.windowDates(b.startdate,b.enddate);change={startdate:b.startdate,enddate:b.enddate};}
 if(mode==='workflow'){
  const selected=ids(b.userids);if(selected.length>15)throw Error('Use up to 15 role approval levels');
  const users=await User.find({_id:{$in:selected},colid:a.colid,role:{$not:/^Student$/i}}).select(projection).lean();if(users.length!==selected.length)throw Error('Select valid staff approvers');
  change={approvers:selected.map(k=>{const u=users.find(u=>String(u._id)===k);return {userid:k,name:u.name,email:u.email,stage:'Role workflow'};})};
 }
 await tx(async session=>{
  await context(a,b.cycleid,role,session);const row=await Config.findOne({colid:a.colid,cycleid:b.cycleid,role}).session(session);
  if((row?.revision||0)!==b.revision)throw Error('Configuration changed. Reload before saving');
  if(mode==='questions'&&await Appraisal.exists({colid:a.colid,cycleid:b.cycleid,role,status:{$ne:'Draft'}}).session(session))throw Error('A submitted appraisal exists. Its questionnaire is locked; create a new cycle');
  if(row){Object.assign(row,change,{user:a.email});row.revision++;await row.save({session});}
  else await Config.create([{colid:a.colid,cycleid:b.cycleid,role,...change,revision:1,user:a.email}],{session});
 });res.json({message:'Role configuration saved'});
}));
router.post('/config/ai',wrap('questions',async(req,res,a)=>{
 const b=req.body,role=text(b.role),cycle=await context(a,b.cycleid,role);
 if(text(b.academicyear)!==cycle.academicyear)throw Error('Select the academic year matching this appraisal cycle');
 if(!['Gemini','OpenAI','Claude','Ollama'].includes(b.provider)||!text(b.model)||text(b.model).length>160||typeof (b.prompt??'')!=='string'||(b.prompt||'').length>6000)throw Error('Select a valid AI provider and model; the optional prompt may contain up to 6000 characters');
 if(await Appraisal.exists({colid:a.colid,cycleid:cycle._id,role,status:{$ne:'Draft'}}))throw Error('A submitted appraisal exists. Its questionnaire is locked; create a new cycle');
 const result=await require('./aiimagefieldextractionctlrds').generateStructuredText({colid:a.colid,provider:b.provider,model:text(b.model),prompt:
  'Generate a staff self-appraisal questionnaire for role '+role+', academic year '+cycle.academicyear+', cycle '+cycle.name+'. Include suitable performance, goals, contributions and professional development sections. Return only JSON {"sections":[{"title":"...","questions":[{"question":"...","type":"Description","maxscore":5,"required":true}]}]}. Use 2 to 4 sections with 3 to 6 questions per section. Allowed question types: Text, Description, Rating, Number, Yes/No, Date. Each question needs a positive maximum score, at most 1000; Rating must use maximum score 5. Questions must allow meaningful employee self assessment and manager scoring. Do not include answers, employee data or scores already awarded. Additional instructions: '+text(b.prompt)});
 res.json({sections:logic.sections(result?.sections)});
}));
router.get('/mine',wrap('self',async(req,res,a)=>{
 const cycles=await Cycle.find({colid:a.colid,roles:a.role}).sort({createdAt:-1}).lean(),configs=await Config.find({colid:a.colid,cycleid:{$in:cycles.map(c=>c._id)},role:a.role}).lean(),rows=await Appraisal.find({colid:a.colid,userid:a._id}).sort({updatedAt:-1}).lean();res.json({cycles,configs,rows});
}));
async function route(a,config,session){
 const links=await Hierarchy.find({colid:a.colid,employeeemail:exact(a.email),status:/^Active$/i}).session(session).lean(),emails=[...new Set(links.map(l=>text(l.manageremail).toLowerCase()).filter(Boolean))];
 if(emails.length!==1)throw Error('Exactly one active manager must be mapped in Organization hierarchy. Please inform HR.');
 const manager=await User.findOne({colid:a.colid,email:exact(emails[0]),role:{$not:/^Student$/i}}).select(projection).session(session).lean();
 if(!manager||String(manager._id)===String(a._id))throw Error('A valid different manager is required');
 if(!config.approvers.length)throw Error('The role approval workflow is not configured. Please inform HR.');
 const people=await User.find({colid:a.colid,_id:{$in:config.approvers.map(p=>p.userid)},role:{$not:/^Student$/i}}).select(projection).session(session).lean();
 if(people.length!==config.approvers.length||people.some(p=>String(p._id)===String(a._id)))throw Error('Role workflow must contain valid approvers other than the applicant');
 return [{userid:String(manager._id),name:manager.name,email:manager.email,stage:'Manager'},...config.approvers.filter(p=>p.userid!==String(manager._id)).map(p=>{const u=people.find(u=>String(u._id)===p.userid);return {userid:String(u._id),name:u.name,email:u.email,stage:'Role workflow'};})];
}
router.post('/self',wrap('self',async(req,res,a)=>{
 const b=req.body;await tx(async session=>{
  const cycle=await context(a,b.cycleid,a.role,session);if(cycle.active!=='Yes')throw Error('This cycle is inactive');
  const config=await Config.findOne({colid:a.colid,cycleid:cycle._id,role:a.role}).session(session);logic.open(config);if(!config.sections.length)throw Error('Questionnaire has not been configured');if(config.revision!==b.configrevision)throw Error('The questionnaire or dates changed. Reload before saving');
  const old=await Appraisal.findOne({colid:a.colid,cycleid:cycle._id,userid:a._id}).session(session);if(old&&!['Draft','Returned'].includes(old.status))throw Error('Submitted or approved appraisals are locked');if((old?.revision||0)!==b.revision)throw Error('Your appraisal changed. Reload before saving');
  const answers=logic.answers(config.sections,b.answers,b.submit===true),row=old||new Appraisal({colid:a.colid,cycleid:cycle._id,userid:a._id});
  Object.assign(row,{cyclename:cycle.name,academicyear:cycle.academicyear,name:a.name,email:a.email,role:a.role,institution:a.institution||'',department:a.department||'',designation:a.designation||'',sections:config.sections,configrevision:config.revision,answers,selfscore:logic.round(answers.reduce((n,q)=>n+(q.selfscore||0),0)),maxscore:logic.questions(config.sections).reduce((n,q)=>n+q.maxscore,0),status:'Draft'});row.revision++;
  if(b.submit===true){row.reviewers=await route(a,config,session);row.step=0;row.currentreviewer=row.reviewers[0].email.toLowerCase();row.status='Manager review';row.submittedat=new Date();row.history.push({stage:'Self',decision:'Submitted',userid:String(a._id),name:a.name,email:a.email,date:new Date(),score:row.selfscore,questions:answers.map(q=>({questionid:q.questionid,score:q.selfscore,comments:'Self response: '+String(q.value),documents:q.documents}))});await notify(session,a,row.currentreviewer,'Appraisal awaiting manager review',`${a.name} submitted ${cycle.name}.`,paths.review);}
  await Config.updateOne({_id:config._id,revision:config.revision},{$inc:{locks:1}},{session});await Cycle.updateOne({_id:cycle._id},{$inc:{locks:1}},{session});await row.save({session});
 });res.json({message:b.submit?'Appraisal submitted to your manager':'Appraisal draft saved'});
}));
router.post('/self/delete',wrap('self',async(req,res,a)=>{const selected=ids(req.body.ids);await tx(async session=>{const q={colid:a.colid,userid:a._id,_id:{$in:selected},status:'Draft','history.0':{$exists:false}};if(await Appraisal.countDocuments(q).session(session)!==selected.length)throw Error('Only never-submitted drafts can be deleted');await Appraisal.deleteMany(q,{session});});res.json({message:'Drafts deleted'});}));
router.get('/reviews',wrap('review',async(req,res,a)=>res.json(await Appraisal.find({colid:a.colid,currentreviewer:exact(a.email),status:{$in:['Manager review','Workflow review']}}).select('-answers -sections -history').sort({submittedat:1}).lean())));
router.post('/review/:id',wrap('review',async(req,res,a)=>{
 const b=req.body;if(!['Approve','Return'].includes(b.decision))throw Error('Select Approve or Return');
 await tx(async session=>{
  const row=await Appraisal.findOne({_id:id(req.params.id),colid:a.colid,status:{$in:['Manager review','Workflow review']}}).session(session);
  if(!row||row.revision!==b.revision||row.reviewers[row.step]?.userid!==String(a._id))throw Error('This appraisal changed or is not assigned to your current review level');
  const questions=logic.evaluation(row.sections,b.questions),score=logic.round(questions.reduce((n,q)=>n+q.score,0));if(b.decision==='Return'&&!questions.some(q=>q.comments))throw Error('Add a comment explaining why the form is being returned');
  row.history.push({stage:row.reviewers[row.step].stage,level:row.step+1,decision:b.decision,userid:String(a._id),name:a.name,email:a.email,date:new Date(),questions,score});row.revisedscore=score;row.revision++;
  if(b.decision==='Return'){row.status='Returned';row.currentreviewer='';await notify(session,a,row.email,'Appraisal returned',`${row.cyclename} was returned with review comments.`,paths.self);}
  else if(row.step+1===row.reviewers.length){row.status='Approved';row.approvedat=new Date();row.currentreviewer='';await notify(session,a,row.email,'Appraisal approved',`${row.cyclename} has completed approval.`,paths.self);}
  else{row.step++;row.status='Workflow review';row.currentreviewer=row.reviewers[row.step].email.toLowerCase();await notify(session,a,row.currentreviewer,'Appraisal awaiting approval',`${row.name}: ${row.cyclename}`,paths.review);}
  await row.save({session});
 });res.json({message:'Review recorded'});
}));
router.get('/appraisals/:id',wrap(['self','review','report','userreport'],async(req,res,a)=>{
 const row=await Appraisal.findOne({_id:id(req.params.id),colid:a.colid}).lean();if(!row)throw Error('Appraisal not found');
 if(!req.allowed.some(k=>['report','userreport'].includes(k))&&String(row.userid)!==String(a._id)&&!row.reviewers.some(r=>r.userid===String(a._id)))return res.sendStatus(403);
 res.json({...row,canreview:req.allowed.includes('review')&&['Manager review','Workflow review'].includes(row.status)&&row.reviewers[row.step]?.userid===String(a._id)});
}));
const filterFields=['academicyear','cyclename','role','institution','department','designation','status','email'];
function filters(body,colid){const q={colid};if(body.cycleid)q.cycleid=id(body.cycleid);if(body.userid)q.userid=id(body.userid);for(const f of Array.isArray(body.filters)?body.filters.slice(0,20):[]){if(!filterFields.includes(f.field)||!Array.isArray(f.values)||!f.values.length||f.values.length>200)throw Error('Choose valid report filters');q[f.field]={$in:f.values.map(v=>{if(typeof v!=='string'||v.length>300)throw Error('Invalid filter value');return v;})};}return q;}
router.get('/report-options',wrap(['report','userreport','increments'],async(req,res,a)=>{const model=req.query.mode==='increments'?Increment:Appraisal;res.json(Object.fromEntries(await Promise.all(filterFields.map(async k=>[k,await model.distinct(k,{colid:a.colid})]))));}));
router.post('/report',wrap(['report','userreport'],async(req,res,a)=>res.json(await Appraisal.find(filters(req.body,a.colid)).select('-sections -answers -history -reviewers').sort({submittedat:-1,createdAt:-1}).lean())));
async function candidates(a,selected,session){const q=Appraisal.find({_id:{$in:selected},colid:a.colid,status:'Approved'});if(session)q.session(session);const rows=await q.lean();if(rows.length!==selected.length||rows.some(r=>r.incrementid))throw Error('Select approved appraisals without an existing increment');if(new Set(rows.map(r=>String(r.userid))).size!==rows.length)throw Error('Select only one appraisal per employee');return rows;}
router.post('/increment-preview',wrap('report',async(req,res,a)=>{
 const pct=logic.percentage(req.body.percentage);if(!logic.date(req.body.effectivedate))throw Error('Select an effective date');const rows=await candidates(a,ids(req.body.ids)),result=[];
 for(const r of rows){const components=logic.increase(await Salary.find({colid:a.colid,empid:r.email,level:/^Active$/i}).lean(),pct);result.push({appraisalid:r._id,revision:r.revision,userid:r.userid,name:r.name,email:r.email,components});}res.json(result);
}));
router.post('/increments',wrap('report',async(req,res,a)=>{
 const b=req.body,pct=logic.percentage(b.percentage),selected=ids(b.ids);if(!logic.date(b.effectivedate)||!text(b.requestkey)||b.requestkey.length>100)throw Error('Select an effective date and a valid request');
 if(await Increment.exists({colid:a.colid,requestkey:b.requestkey}))return res.json({message:'This increment request was already recorded. Refresh the report.'});
 await tx(async session=>{
  const rows=await candidates(a,selected,session);
  for(const r of rows){
   await salaryService.lock(a.colid,r.userid,session);
   if(await Increment.exists({colid:a.colid,userid:r.userid,status:{$in:['Scheduled','Blocked']}}).session(session))throw Error(`${r.name} already has a pending increment`);
   const source=await Salary.find({colid:a.colid,empid:r.email,level:/^Active$/i}).session(session).lean(),components=logic.increase(source,pct),preview=Array.isArray(b.preview)?b.preview.find(p=>p.appraisalid===String(r._id)):null;
   if(!preview||preview.revision!==r.revision||!logic.baselineMatches(source,preview.components)||!components.every(c=>preview.components.some(p=>p.sourceid===c.sourceid&&p.after===c.after)))throw Error('Salary or appraisal changed since preview. Reload before applying');
   const increment=new Increment({colid:a.colid,appraisalid:r._id,cycleid:r.cycleid,cyclename:r.cyclename,academicyear:r.academicyear,userid:r.userid,name:r.name,email:r.email,role:r.role,institution:r.institution,department:r.department,designation:r.designation,percentage:pct,effectivedate:b.effectivedate,status:'Scheduled',components,before:logic.round(components.reduce((n,c)=>n+c.before,0)),after:logic.round(components.reduce((n,c)=>n+c.after,0)),increase:logic.round(components.reduce((n,c)=>n+c.increase,0)),selfscore:r.selfscore,revisedscore:r.revisedscore,requestkey:b.requestkey,createdby:a.email,createdname:a.name});
   for(let i=0;i<source.length;i++){const old=source[i],c=increment.components.find(c=>c.sourceid===String(old._id));const [salary]=await Salary.create([{name:a.name||a.email,user:a.email,colid:a.colid,structure:old.structure,structureid:old.structureid,employee:r.name,empid:r.email,component:old.component,amount:c.after,type:old.type,level:'Scheduled',effectivedate:new Date(b.effectivedate+'T00:00:00+05:30'),applieddate:new Date(b.effectivedate+'T00:00:00+05:30'),status1:old.status1||'Active',employer:old.employer,comments:`Appraisal increment ${pct}%: ${r.cyclename}`,appraisalIncrementId:String(increment._id),appraisalSourceId:String(old._id)}],{session});c.newid=String(salary._id);}
   await increment.save({session});const changed=await Appraisal.updateOne({_id:r._id,colid:a.colid,revision:r.revision,incrementid:{$exists:false}},{$set:{incrementid:increment._id},$inc:{revision:1}},{session});if(!changed.matchedCount)throw Error('An increment was already recorded for this appraisal');
   await salaryService.activate(increment,session);
   await notify(session,a,r.email,'Salary increment recorded',`${pct}% increment effective ${b.effectivedate}.`,paths.self);
  }
 });res.json({message:'Increments recorded. Due increments are applied; future increments are scheduled.'});
}));
router.post('/increment-report',wrap('increments',async(req,res,a)=>{await salaryService.activateDue(a.colid);const q=filters(req.body,a.colid);if(req.body.from||req.body.to){if((req.body.from&&!logic.date(req.body.from))||(req.body.to&&!logic.date(req.body.to))||(req.body.from&&req.body.to&&req.body.from>req.body.to))throw Error('Choose a valid effective-date range');q.effectivedate={...(req.body.from?{$gte:req.body.from}:{}),...(req.body.to?{$lte:req.body.to}:{})};}res.json(await Increment.find(q).sort({createdAt:-1}).lean());}));
router.post('/increments/cancel',wrap('increments',async(req,res,a)=>{
 const selected=ids(req.body.ids),reason=text(req.body.reason);if(!reason)throw Error('Enter a cancellation reason');await tx(async session=>{for(const k of selected){const row=await Increment.findOne({_id:k,colid:a.colid,status:{$in:['Scheduled','Blocked']}}).session(session);if(!row)throw Error('Only scheduled or blocked increments can be cancelled');await salaryService.lock(a.colid,row.userid,session);await Salary.updateMany({colid:a.colid,appraisalIncrementId:String(row._id),level:'Scheduled'},{$set:{level:'Cancelled'}},{session});row.status='Cancelled';row.reason=reason;row.cancelledby=a.email;row.cancelledat=new Date();await row.save({session});await Appraisal.updateOne({_id:row.appraisalid,colid:a.colid,incrementid:row._id},{$unset:{incrementid:1},$inc:{revision:1}},{session});}});res.json({message:'Scheduled increments cancelled. Active salary is unchanged.'});
}));
router.post('/letters',wrap('increments',async(req,res,a)=>{
 const selected=ids(req.body.ids),rows=await Increment.find({_id:{$in:selected},colid:a.colid,status:{$in:['Scheduled','Applied']}}).lean();if(rows.length!==selected.length)throw Error('Select only applied or scheduled increments');const institution=await require('../Models/insdetails').findOne({colid:a.colid}).lean();res.json({rows,institution:institution||{}});
}));
const upload=require('multer')({storage:require('multer').memoryStorage(),limits:{fileSize:20*1024*1024}}).single('file');
router.post('/upload',wrap(['self','review'],async(req,res,a)=>{
 await new Promise((resolve,reject)=>upload(req,res,e=>e?reject(e):resolve()));const f=req.file;
 if(!f||!['application/pdf','image/png','image/jpeg','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'].includes(f.mimetype))throw Error('Upload PDF, Word, Excel, PNG or JPG up to 20 MB');
 const cfg=await require('../Models/awsconfig').findOne({colid:a.colid,type:/^aws$/i,default:/^yes$/i}).lean();if(!cfg?.bucket||!cfg.region||!cfg.username||!cfg.password)throw Error('Configure default AWS storage');const key=`${a.colid}/hr-appraisal/${require('crypto').randomUUID()}${require('path').extname(f.originalname).replace(/[^.a-z0-9]/gi,'')}`;
 await new(require('aws-sdk').S3)({region:cfg.region,accessKeyId:cfg.username,secretAccessKey:cfg.password}).putObject({Bucket:cfg.bucket,Key:key,Body:f.buffer,ContentType:f.mimetype}).promise();res.json({name:f.originalname,url:`https://${cfg.bucket}.s3.${cfg.region}.amazonaws.com/${key}`});
}));
module.exports=router;

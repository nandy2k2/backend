const router=require('express').Router(),mongoose=require('mongoose'),jwt=require('jsonwebtoken'),multer=require('multer');
const {Workflow,Service,Case}=require('../Models/hrmanagementds'),User=require('../Models/user'),logic=require('../services/hrManagement');
const {text,kinds}=logic;
const paths={service:'/hr-service-records',ndWorkflow:'/hr-employee-no-dues-workflow',ndRequest:'/hr-employee-no-dues-request',ndReview:'/hr-employee-no-dues-approvals',ndTrack:'/hr-employee-no-dues-track',ndAdmin:'/hr-employee-no-dues-certificates',ndReport:'/hr-employee-no-dues-report',discWorkflow:'/hr-disciplinary-workflow',discInitiate:'/hr-disciplinary-initiate',discMine:'/hr-disciplinary-my-actions',discReview:'/hr-disciplinary-approvals',discActions:'/hr-disciplinary-action-taken',discReport:'/hr-disciplinary-report'};
const projection='name email role colid institution department designation status isdisabled';
const directory=['service','ndWorkflow','discWorkflow','discInitiate','ndAdmin','ndReport','discActions','discReport'];
const configKey=k=>k==='nd'?'ndWorkflow':'discWorkflow',requestKey=k=>k==='nd'?'ndRequest':'discInitiate',reviewKey=k=>k==='nd'?'ndReview':'discReview',reportKey=k=>k==='nd'?'ndReport':'discReport';
const fail=message=>Object.assign(Error(message),{status:409});
const id=v=>{if(!mongoose.isValidObjectId(v))throw Error('Select a valid record');return v;};
const ids=v=>{if(!Array.isArray(v)||!v.length||v.length>100)throw Error('Select 1 to 100 records');v.forEach(id);return [...new Set(v.map(String))];};
const tx=async fn=>{const session=await mongoose.startSession();try{return await session.withTransaction(()=>fn(session));}finally{await session.endSession();}};
async function can(a,key){if(/^Sysadmin$/i.test(a.role))return true;const path=paths[key];if(!path)return false;if(await require('../Models/userPageExclusion').exists({colid:a.colid,userid:a._id,role:a.role,denied:path}))return false;return /^All$/i.test(a.role)||await require('../Models/menuaccessds').exists({colid:a.colid,role:a.role,path,access:'Allow'})||await require('../services/additionalAccess').hasPage(a,path);}
const wrap=(keys,fn)=>async(req,res)=>{
 let token;try{token=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);}catch{return res.status(401).json({message:'Please log in again'});}
 try{
  if(token.purpose||typeof token.user!=='string')return res.sendStatus(401);
  const login=await require('../services/linkedInstitutionSession').actor(token);if(!login||/^Student$/i.test(login.role))return res.sendStatus(403);
  const profile=await User.findOne({_id:login._id,colid:login.authenticationcolid||login.colid}).select(projection).lean();if(!profile)return res.sendStatus(401);if(profile.status===0||/^yes$/i.test(profile.isdisabled||''))return res.sendStatus(403);
  const a={...profile,colid:login.colid},requested=text(req.query?.view||req.body?.view),candidates=[].concat(keys),allowed=[];
  for(const key of requested&&candidates.includes(requested)?[requested]:candidates){
   if(login.authenticationcolid&&Number(login.authenticationcolid)!==Number(a.colid)&&['ndRequest','ndTrack','discMine'].includes(key))continue;
   if(await can(a,key))allowed.push(key);
  }
  if(!allowed.length)return res.status(403).json({message:'HR page access is required'});req.allowed=allowed;res.set('Cache-Control','no-store');await fn(req,res,a);
 }catch(e){res.status(e.code===11000||e.status===409?409:400).json({message:e.code===11000?'This request already exists or changed concurrently. Reload before continuing.':e.message});}
};
const notice=(session,a,email,title,message,link)=>require('../Models/userinboxnotification').create([{colid:a.colid,recipient:email,title,text:message,link}],{session});
async function employee(a,userid,session){let q=User.findOne({_id:id(userid),colid:a.colid,role:{$not:/^Student$/i}}).select(projection);if(session)q=q.session(session);const u=await q.lean();if(!u)throw Error('Select a non-student employee from this institution');return u;}
const event=(a,type,extra={})=>({event:type,actorid:String(a._id),actor:a.name,email:a.email,date:new Date(),...extra});
async function route(a,flow,u,session){
 if(!flow||!logic.matches(flow,u))throw Error('Select an active workflow matching the employee role, institution and department');
 const people=await User.find({colid:a.colid,_id:{$in:flow.levels.map(l=>l.userid)},role:{$not:/^Student$/i}}).select(projection).session(session).lean();
 return logic.route(flow,people,u._id);
}
function viewKeys(kind){return kind==='nd'?['ndRequest','ndTrack','ndReview','ndAdmin','ndReport']:['discInitiate','discMine','discReview','discActions','discReport'];}
function caseScope(a,kind,view){
 const q={colid:a.colid,kind:kinds[kind]};
 if(['ndRequest','ndTrack'].includes(view))q.employeeid=a._id;
 if(view==='discMine'){q.employeeid=a._id;q.status={$ne:'Draft'};}
 if(view==='discInitiate')q.initiatorid=a._id;
 if(view===reviewKey(kind))q.$or=[{currentreviewerid:String(a._id)},{'history':{$elemMatch:{actorid:String(a._id),event:'Reviewed'}}}];
 if(view==='ndAdmin')q.status='Approved';
 if(view==='discActions')q.status={$in:['Approved','Closed']};
 return q;
}
router.get('/employees/options',wrap(directory,async(req,res,a)=>{
 const selected=text(req.query.field);if(selected&&!logic.userFields.includes(selected))throw Error('Choose a valid employee filter');
 const values=await Promise.all((selected?[selected]:logic.userFields).map(async f=>[f,[...new Set((await User.distinct(f,{colid:a.colid,role:{$not:/^Student$/i}})).map(v=>String(v??'')))].sort()]));
 res.json(Object.fromEntries(values));
}));
router.post('/employees/search',wrap(directory,async(req,res,a)=>{
 const q={colid:a.colid,$and:[{role:{$not:/^Student$/i}},logic.filters(req.body,logic.userFields)]},search=text(req.body.search).slice(0,100);
 if(search)q.$or=['name','email'].map(k=>({[k]:new RegExp(logic.escaped(search),'i')}));
 const page=Math.max(0,Math.floor(Number(req.body.page)||0)),limit=25;
 res.json({rows:await User.find(q).select(projection).sort({name:1,_id:1}).skip(page*limit).limit(limit).lean(),total:await User.countDocuments(q)});
}));
router.get('/users',wrap(directory,async(req,res,a)=>{
 const search=new RegExp(logic.escaped(text(req.query.search).slice(0,100)),'i');
 res.json(await User.find({colid:a.colid,role:{$not:/^Student$/i},$or:[{name:search},{email:search}]}).select(projection).sort({name:1}).limit(50).lean());
}));
router.get('/me',wrap(Object.keys(paths),async(req,res,a)=>res.json(a)));
router.post('/service/search',wrap('service',async(req,res,a)=>{
 const q={colid:a.colid,employeeid:id(req.body.employeeid),...logic.range(req.body)};
 res.json(await Service.find(q).sort({eventdate:-1}).lean());
}));
router.post('/service/save',wrap('service',async(req,res,a)=>{
 const b=req.body,u=await employee(a,b.employeeid),content=logic.content({...b,description:b.details},true),values={title:content.title,details:content.description,eventdate:content.eventdate,documents:content.documents,updatedby:a.email};
 let row;if(b.id){const old=await Service.findOne({_id:id(b.id),colid:a.colid,employeeid:u._id}).lean();if(!old||old.revision!==b.revision)throw fail('Service record changed. Reload');
  row=await Service.findOneAndUpdate({_id:old._id,colid:a.colid,revision:old.revision},{$set:values,$inc:{revision:1},$push:{history:event(a,'Edited',{snapshot:{title:old.title,details:old.details,eventdate:old.eventdate,documents:old.documents}})}},{new:true,runValidators:true}).lean();if(!row)throw fail('Service record changed. Reload');
 }else row=await Service.create({colid:a.colid,...logic.profile(u),...values,createdby:a.email,history:[event(a,'Created')]});
 res.json({message:'Service record saved',row});
}));
router.post('/service/delete',wrap('service',async(req,res,a)=>{const result=await Service.deleteMany({colid:a.colid,_id:{$in:ids(req.body.ids)}});res.json({message:result.deletedCount+' service records deleted'});}));
for(const kind of Object.keys(kinds)){
 router.get('/'+kind+'/workflows',wrap(configKey(kind),async(req,res,a)=>res.json({rows:await Workflow.find({colid:a.colid,kind:kinds[kind]}).sort({name:1}).lean(),roles:(await User.distinct('role',{colid:a.colid})).filter(r=>r&&!/^Student$/i.test(r)),institutions:await User.distinct('institution',{colid:a.colid}),departments:await User.distinct('department',{colid:a.colid})})));
 router.post('/'+kind+'/workflow',wrap(configKey(kind),async(req,res,a)=>{
  const b=req.body,name=text(b.name),roles=Array.isArray(b.roles)?[...new Set(b.roles.map(text).filter(Boolean))]:[];
  if(!name||name.length>200||!['Yes','No'].includes(b.active)||!Array.isArray(b.levels)||!b.levels.length||b.levels.length>15||roles.some(r=>/^Student$/i.test(r)))throw Error('Enter name, active status and 1 to 15 approval levels');
  const selected=ids(b.levels.map(l=>l.userid)),people=await User.find({_id:{$in:selected},colid:a.colid,role:{$not:/^Student$/i}}).select(projection).lean();
  const levels=logic.route({levels:b.levels},people,'');
  const values={name,roles,institution:text(b.institution),department:text(b.department),active:b.active,levels,updatedby:a.email};
  let row;if(b.id){row=await Workflow.findOneAndUpdate({_id:id(b.id),colid:a.colid,kind:kinds[kind],revision:b.revision},{$set:values,$inc:{revision:1}},{new:true,runValidators:true}).lean();if(!row)throw fail('Workflow changed. Reload');}
  else row=await Workflow.create({colid:a.colid,kind:kinds[kind],...values,createdby:a.email});
  res.json({message:'Approval workflow saved; existing submitted cases keep their original route',row});
 }));
 router.post('/'+kind+'/workflows/delete',wrap(configKey(kind),async(req,res,a)=>{
  const selected=ids(req.body.ids);await tx(async session=>{if(await Case.exists({colid:a.colid,kind:kinds[kind],workflowid:{$in:selected}}).session(session))throw Error('A referenced workflow cannot be deleted. Deactivate it instead');await Workflow.deleteMany({colid:a.colid,kind:kinds[kind],_id:{$in:selected}},{session});});res.json({message:'Workflows deleted'});
 }));
 router.get('/'+kind+'/available',wrap(requestKey(kind),async(req,res,a)=>{
  const u=kind==='nd'?a:await employee(a,req.query.employeeid);
  const rows=await Workflow.find({colid:a.colid,kind:kinds[kind],active:'Yes'}).lean();res.json(rows.filter(f=>logic.matches(f,u)).map(f=>({_id:f._id,name:f.name,revision:f.revision})));
 }));
 router.post('/'+kind+'/save',wrap(requestKey(kind),async(req,res,a)=>{
  const b=req.body,submit=b.submit===true,content=logic.content(b,submit);
  if(!text(b.requestkey)||text(b.requestkey).length>100)throw Error('Invalid request key');
  let result;await tx(async session=>{
   const u=kind==='nd'?await employee(a,a._id,session):await employee(a,b.employeeid,session);
   let old=b.id?await Case.findOne({_id:id(b.id),colid:a.colid,kind:kinds[kind],initiatorid:a._id}).session(session):null;
   if(b.id&&!old)throw Error('Case not found');if(old&&(!['Draft',...(kind==='nd'?['Rejected']:[])].includes(old.status)||old.revision!==b.revision))throw fail('Submitted case is locked or changed. Reload');
   if(old&&String(old.employeeid)!==String(u._id))throw Error('Employee cannot be changed for this case');
   if(!old){const duplicate=await Case.findOne({colid:a.colid,kind:kinds[kind],initiatorid:a._id,requestkey:text(b.requestkey)}).session(session);if(duplicate){result=duplicate;return;}}
   const flow=await Workflow.findOne({_id:id(b.workflowid),colid:a.colid,kind:kinds[kind]}).session(session);
   if(!flow||!logic.matches(flow,u))throw Error('Select an active matching workflow');
   if(b.workflowrevision!==flow.revision)throw fail('Workflow changed. Reload before submitting');
   const row=old||new Case({colid:a.colid,kind:kinds[kind],...logic.profile(u),initiatorid:a._id,initiator:a.name,initiatoremail:a.email,requestkey:text(b.requestkey)});
   Object.assign(row,content,{workflowid:flow._id,workflowname:flow.name,workflowrevision:flow.revision,status:'Draft'});row.revision++;
   if(submit){
    row.levels=await route(a,flow,u,session);row.step=0;row.attempt++;row.submittedat=new Date();row.status=kind==='nd'?'Pending approval':'Awaiting clarification';row.currentreviewerid=kind==='nd'?row.levels[0].userid:'';row.currentreviewer=kind==='nd'?row.levels[0].email:'';
    row.history.push(event(a,kind==='nd'?'Submitted':'Employee notified',{attempt:row.attempt,snapshot:{title:row.title,description:row.description,eventdate:row.eventdate,documents:row.documents}}));
    await notice(session,a,kind==='nd'?row.currentreviewer:row.employeeemail,kind==='nd'?'Employee no dues awaiting approval':'Disciplinary clarification requested',row.title,kind==='nd'?paths.ndReview:paths.discMine);
   }
   await Workflow.updateOne({_id:flow._id,colid:a.colid,revision:flow.revision},{$inc:{locks:1}},{session});await row.save({session});result=row;
  });res.json({message:submit?(kind==='nd'?'No dues request submitted':'Employee notified; awaiting clarification'):'Draft saved',row:result});
 }));
 router.get('/'+kind+'/options',wrap(viewKeys(kind),async(req,res,a)=>{
  const view=text(req.query.view);if(!req.allowed.includes(view))return res.sendStatus(403);const q=caseScope(a,kind,view);
  res.json(Object.fromEntries(await Promise.all(logic.fields.map(async f=>[f,[...new Set((await Case.distinct(f,q)).map(v=>String(v??'')))].sort()]))));
 }));
 router.post('/'+kind+'/search',wrap(viewKeys(kind),async(req,res,a)=>{
  const b=req.body,view=text(b.view);if(!req.allowed.includes(view))return res.sendStatus(403);
  const q={$and:[caseScope(a,kind,view),logic.filters(b),logic.range(b)]};
  if(b.employeeid)q.$and.push({employeeid:new mongoose.Types.ObjectId(id(b.employeeid))});
  if(view===reviewKey(kind))q.$and.push(b.tab==='Completed'?{history:{$elemMatch:{actorid:String(a._id),event:'Reviewed'}}}:{status:'Pending approval',currentreviewerid:String(a._id)});
  if(view==='discActions')q.$and.push({actionstatus:b.tab==='Closed'?'Closed':'Pending'});
  const page=Math.max(0,Math.floor(Number(b.page)||0)),size=25;
  const [data]=await Case.aggregate([{$match:q},{$facet:{rows:[{$sort:{createdAt:-1,_id:-1}},{$skip:page*size},{$limit:size},{$project:{history:0,documents:0,description:0,levels:0,clarification:0,closure:0}}],count:[{$count:'total'}],status:[{$group:{_id:'$status',count:{$sum:1}}}],department:[{$group:{_id:'$department',count:{$sum:1}}}]}}]);
  res.json({rows:data.rows,total:data.count[0]?.total||0,status:data.status,department:data.department});
 }));
 router.get('/'+kind+'/case/:id',wrap(viewKeys(kind),async(req,res,a)=>{
  const view=text(req.query.view);if(!req.allowed.includes(view))return res.sendStatus(403);
  const row=await Case.findOne({_id:id(req.params.id),...caseScope(a,kind,view)}).lean();if(!row)throw Error('Case not found or access denied');
  res.json({...row,canreview:row.status==='Pending approval'&&String(row.currentreviewerid)===String(a._id)&&view===reviewKey(kind),canclarify:kind==='disciplinary'&&view==='discMine'&&row.status==='Awaiting clarification',canclose:kind==='disciplinary'&&view==='discActions'&&row.status==='Approved'&&row.actionstatus==='Pending'&&String(row.employeeid)!==String(a._id)});
 }));
 router.post('/'+kind+'/review/:id',wrap(reviewKey(kind),async(req,res,a)=>{
  const b=req.body,comment=logic.comment(b,b.decision==='Rejected');let result;
  await tx(async session=>{
   const row=await Case.findOne({_id:id(req.params.id),colid:a.colid,kind:kinds[kind]}).session(session);if(!row||row.revision!==b.revision)throw fail('Case changed. Reload before reviewing');
   const next=logic.approve(row,a._id,b.decision);row.history.push(event(a,'Reviewed',{...comment,attempt:row.attempt,level:row.step+1,decision:b.decision}));Object.assign(row,next);row.revision++;await row.save({session});result=row;
   await notice(session,a,row.status==='Pending approval'?row.currentreviewer:row.employeeemail,row.kind+' '+row.status.toLowerCase(),row.title,row.status==='Pending approval'?paths[reviewKey(kind)]:kind==='nd'?paths.ndTrack:paths.discMine);
   if(kind==='disciplinary'&&row.status!=='Pending approval'&&row.initiatoremail!==row.employeeemail)await notice(session,a,row.initiatoremail,'Disciplinary case '+row.status.toLowerCase(),row.title,row.status==='Approved'?paths.discActions:paths.discInitiate);
  });res.json({message:'Decision recorded',row:result});
 }));
 router.post('/'+kind+'/delete',wrap([requestKey(kind),reportKey(kind)],async(req,res,a)=>{
  const selected=ids(req.body.ids),q={colid:a.colid,kind:kinds[kind],_id:{$in:selected},status:'Draft','history.event':{$nin:['Submitted','Employee notified','Clarification submitted','Reviewed','Action closed','Certificate issued']}};
  if(!req.allowed.includes(reportKey(kind)))q.initiatorid=a._id;
  if(await Case.countDocuments(q)!==selected.length)throw Error('Only never-submitted drafts can be deleted. Submitted cases are retained for audit');const r=await Case.deleteMany(q);res.json({message:r.deletedCount+' drafts deleted'});
 }));
}
router.post('/disciplinary/clarify/:id',wrap('discMine',async(req,res,a)=>{
 const b=req.body,content=logic.comment(b,true);await tx(async session=>{
  const row=await Case.findOne({_id:id(req.params.id),colid:a.colid,kind:'Disciplinary',employeeid:a._id,status:'Awaiting clarification',revision:b.revision}).session(session);if(!row)throw fail('Clarification is already submitted or the case changed');
  row.clarification={...content,date:new Date()};row.status='Pending approval';row.step=0;row.currentreviewerid=row.levels[0].userid;row.currentreviewer=row.levels[0].email;row.revision++;row.history.push(event(a,'Clarification submitted',{...content,attempt:row.attempt}));await row.save({session});
  await notice(session,a,row.currentreviewer,'Disciplinary case awaiting approval',row.title,paths.discReview);
 });res.json({message:'Clarification submitted and approval started'});
}));
router.post('/disciplinary/close/:id',wrap('discActions',async(req,res,a)=>{
 const b=req.body,content=logic.comment(b,true),actiondate=logic.date(b.actiondate);
 await tx(async session=>{
  const row=await Case.findOne({_id:id(req.params.id),colid:a.colid,kind:'Disciplinary',status:'Approved',actionstatus:'Pending',revision:b.revision}).session(session);
  if(!row)throw fail('Only approved cases pending action can be closed');if(String(row.employeeid)===String(a._id))throw Error('You cannot close a disciplinary action against yourself');
  row.closure={...content,actiondate,date:new Date(),actor:a.name,email:a.email};row.actionstatus='Closed';row.status='Closed';row.revision++;row.history.push(event(a,'Action closed',{...content,attempt:row.attempt,snapshot:{actiondate}}));await row.save({session});
  await notice(session,a,row.employeeemail,'Disciplinary action closed',row.title,paths.discMine);
 });res.json({message:'Action taken recorded and case closed'});
}));
router.post('/nd/certificates',wrap(['ndRequest','ndTrack','ndAdmin'],async(req,res,a)=>{
 const selected=ids(req.body.ids),rows=[];
 const admin=req.allowed.includes('ndAdmin'),institution=await require('../Models/insdetails').findOne({colid:a.colid}).lean();if(!institution?.institutionname)throw Error('Configure Institution details before generating certificates');
 await tx(async session=>{for(const key of selected){
  const row=await Case.findOne({_id:key,colid:a.colid,kind:'NoDues',...(admin?{}:{employeeid:a._id})}).session(session);if(!row||!logic.ready(row))throw Error('Each selected employee must have a fully approved no dues request');
  if(!row.certificate?.number){row.certificate={number:'HR-NDC-'+a.colid+'-'+String(row._id).toUpperCase(),issuedat:new Date(),issuedby:a.email,institutionname:institution.institutionname,address:institution.address||'',logolink:institution.logolink||''};row.history.push(event(a,'Certificate issued',{attempt:row.attempt}));row.revision++;await row.save({session});}
  rows.push(row.toObject());
 }});res.json({rows});
}));
const uploader=multer({storage:multer.memoryStorage(),limits:{fileSize:20*1024*1024}}).single('file');
router.post('/upload',wrap(['service','ndRequest','ndReview','discInitiate','discMine','discReview','discActions'],async(req,res,a)=>{
 await new Promise((resolve,reject)=>uploader(req,res,e=>e?reject(e):resolve()));const f=req.file;
 if(!f||!['application/pdf','image/png','image/jpeg','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'].includes(f.mimetype))throw Error('Upload PDF, Word, Excel, PNG or JPG up to 20 MB');
 const cfg=await require('../Models/awsconfig').findOne({colid:a.colid,type:/^aws$/i,default:/^yes$/i}).lean();if(!cfg?.bucket||!cfg.region||!cfg.username||!cfg.password)throw Error('Configure default AWS storage for this institution');
 const key=a.colid+'/hr-management/'+require('crypto').randomUUID()+require('path').extname(f.originalname).replace(/[^.a-z0-9]/gi,'');
 await new(require('aws-sdk').S3)({region:cfg.region,accessKeyId:cfg.username,secretAccessKey:cfg.password}).putObject({Bucket:cfg.bucket,Key:key,Body:f.buffer,ContentType:f.mimetype}).promise();res.json({name:f.originalname,url:'https://'+cfg.bucket+'.s3.'+cfg.region+'.amazonaws.com/'+key});
}));
module.exports=router;

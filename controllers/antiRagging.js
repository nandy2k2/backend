const router=require('express').Router(),mongoose=require('mongoose'),jwt=require('jsonwebtoken'),multer=require('multer');
const {Undertaking,Workflow,Request}=require('../Models/antiraggingds'),User=require('../Models/user'),logic=require('../services/antiRagging');
const {text}=logic,paths={undertakings:'/anti-ragging-undertakings',undertakingReport:'/anti-ragging-undertaking-report',workflow:'/anti-ragging-workflow',review:'/anti-ragging-approvals',actions:'/anti-ragging-action-taken',requestReport:'/anti-ragging-request-report',actionReport:'/anti-ragging-action-report'};
const staff=Object.keys(paths),projection='name email regno role colid academicyear program programcode semester regulation section institution status isdisabled';
const id=v=>{if(!mongoose.isValidObjectId(v))throw Error('Select a valid record');return v;},conflict=()=>Object.assign(Error('This record changed or was already submitted. Reload before continuing.'),{status:409});
const event=(a,name,extra={})=>({event:name,actorid:String(a._id),actor:a.name,email:a.email,date:new Date(),...extra});
async function can(a,key){if(!paths[key])return false;if(/^Sysadmin$/i.test(a.role))return true;if(await require('../Models/userPageExclusion').exists({colid:a.colid,userid:a._id,role:a.role,denied:paths[key]}))return false;return /^All$/i.test(a.role)||await require('../Models/menuaccessds').exists({colid:a.colid,role:a.role,path:paths[key],access:'Allow'})||await require('../services/additionalAccess').hasPage(a,paths[key]);}
const wrap=(keys,fn)=>async(req,res)=>{
 let token;try{token=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);}catch{return res.sendStatus(401);}
 try{
  if(token.purpose||typeof token.user!=='string')return res.sendStatus(401);const login=await require('../services/linkedInstitutionSession').actor(token);if(!login)return res.sendStatus(401);
  const person=await User.findOne({_id:login._id,colid:login.authenticationcolid||login.colid}).select(projection).lean();if(!person||person.status===0||/^yes$/i.test(person.isdisabled||''))return res.sendStatus(403);
  const a={...person,colid:login.colid},student=/^Student$/i.test(a.role),view=text(req.query?.view||req.body?.view);req.allowed=[];
  if(student){if(![].concat(keys).includes('student')||Number(login.authenticationcolid||a.colid)!==Number(a.colid))return res.sendStatus(403);req.allowed=['student'];}
else for(const k of view&&view!=='student'&&[].concat(keys).includes(view)?[view]:[].concat(keys).filter(k=>k!=='student'))if(await can(a,k))req.allowed.push(k);
  if(!req.allowed.length)return res.status(403).json({message:'Anti Ragging page access is required'});res.set('Cache-Control','no-store');await fn(req,res,a);
 }catch(e){res.status(e.code===11000||e.status===409?409:400).json({message:e.code===11000?'This entry already exists. Reload to view the saved record.':e.message});}
};
async function notify(a,email,title,link){try{await require('../Models/userinboxnotification').create({colid:a.colid,recipient:email,title,text:'A confidential anti-ragging request has been updated. Open the protected page to view details.',link});return false;}catch{return true;}}
const institution=async(a,required=true)=>{const ins=await require('../Models/insdetails').findOne({colid:a.colid}).select('institutionname address logolink').lean();if(required&&!ins?.institutionname)throw Error('Configure Institution details before printing');return ins||{};};
router.get('/header',wrap(['student',...staff],async(req,res,a)=>res.json(await institution(a))));
router.get('/mine',wrap('student',async(req,res,a)=>res.json({student:logic.profile(a),undertaking:await Undertaking.findOne({colid:a.colid,studentid:a._id,academicyear:a.academicyear}).lean(),requests:await Request.find({colid:a.colid,studentid:a._id}).sort({createdAt:-1}).lean(),workflows:(await Workflow.find({colid:a.colid,active:'Yes'}).lean()).filter(f=>logic.eligible(f,a)).map(f=>({_id:f._id,name:f.name,revision:f.revision})),declaration:logic.declaration,version:logic.version})));
router.post('/undertaking/accept',wrap('student',async(req,res,a)=>{
 if(!a.academicyear||req.body.academicyear!==a.academicyear||req.body.accepted!==true)throw Error('Select your current academic year and explicitly accept the declaration');
 const q={colid:a.colid,studentid:a._id,academicyear:a.academicyear};const row=await Undertaking.findOneAndUpdate(q,{$setOnInsert:{colid:a.colid,...logic.profile(a),version:logic.version,declaration:logic.declaration,acceptedat:new Date(),history:[event(a,'Declaration accepted')]}},{upsert:true,new:true,setDefaultsOnInsert:true,runValidators:true}).lean();res.json({message:'Declaration accepted',row});
}));
router.post('/undertaking/signed',wrap('student',async(req,res,a)=>{
 const files=logic.documents(req.body.documents);if(files.length!==1)throw Error('Upload or link one signed PDF/JPG/PNG form');
 const old=await Undertaking.findOne({colid:a.colid,studentid:a._id,academicyear:a.academicyear}).lean();if(!old?.acceptedat)throw Error('Accept the declaration before uploading a signed form');if(old.revision!==req.body.revision)throw conflict();
 const row=await Undertaking.findOneAndUpdate({_id:old._id,colid:a.colid,revision:old.revision},{$set:{signedform:files[0],uploadedat:new Date()},$inc:{revision:1},$push:{history:event(a,'Signed form uploaded',{documents:files,snapshot:{previousform:old.signedform||null}})}},{new:true,runValidators:true}).lean();if(!row)throw conflict();res.json({message:'Signed form saved; upload recorded, not independently verified',row});
}));
router.post('/undertaking/document',wrap(['student','undertakings','undertakingReport'],async(req,res,a)=>{
 const own=req.allowed.includes('student'),year=text(req.body.academicyear);if(!year)throw Error('Select academic year');
 const student=own?a:await User.findOne({_id:id(req.body.studentid),colid:a.colid,role:/^Student$/i}).select(projection).lean();if(!student)throw Error('Student not found');if(own&&year!==a.academicyear)throw Error('Select your current academic year');
 const row=await Undertaking.findOne({colid:a.colid,studentid:student._id,academicyear:year}).lean();if(!row&&year!==student.academicyear)throw Error('No undertaking exists for this academic year');res.json({student:row||logic.profile(student),undertaking:row,declaration:row?.declaration||logic.declaration,version:row?.version||logic.version,institution:await institution(a)});
}));
router.get('/setup',wrap(staff,async(req,res,a)=>{
 const view=text(req.query.view);if(!req.allowed.includes(view))return res.sendStatus(403);
 const years=[...new Set([...await User.distinct('academicyear',{colid:a.colid,role:/^Student$/i}),...await require('../Models/mprograms').distinct('year',{colid:a.colid})].filter(Boolean))].sort().reverse();
 const programs=await require('../Models/mprograms').find({colid:a.colid}).select('year program programcode').sort({program:1}).lean();
 const options=Object.fromEntries(await Promise.all(logic.studentFields.map(async f=>{const values=view==='workflow'?[]:['undertakings','undertakingReport'].includes(view)?await User.distinct(f==='student'?'name':f,{colid:a.colid,role:/^Student$/i}):await Request.distinct(f,scope(a,view));return [f,[...new Set(values.map(v=>String(v??'')))].sort()];})));
 options.status=['undertakings','undertakingReport'].includes(view)?['Not accepted','Accepted - upload pending','Signed form uploaded']:['Draft','Pending approval','Approved','Rejected','Closed'];options.actionstatus=['Pending','In progress','Closed'];
 if(['actions','requestReport','actionReport'].includes(view)){options.actionby=await Request.distinct('action.actor',scope(a,view));options.actionemail=await Request.distinct('action.email',scope(a,view));}
 res.json({years,programs,options});
}));
router.post('/undertakings/search',wrap(['undertakings','undertakingReport'],async(req,res,a)=>{
 const b=req.body,year=text(b.academicyear);if(!year)throw Error('Select academic year');
 const filters=logic.filters(b,[...logic.studentFields,'status']),roster={colid:a.colid,role:/^Student$/i,academicyear:year};
 for(const [k,v]of Object.entries(filters))if(k!=='status')roster[k==='student'?'name':k]=v;
 const page=Math.max(0,Math.floor(Number(b.page)||0)),pipeline=[{$match:roster},{$lookup:{from:Undertaking.collection.name,let:{sid:'$_id'},pipeline:[{$match:{$expr:{$and:[{$eq:['$studentid','$$sid']},{$eq:['$colid',a.colid]},{$eq:['$academicyear',year]}]}}}],as:'undertaking'}},{$set:{undertaking:{$arrayElemAt:['$undertaking',0]}}},{$set:{undertakingstatus:{$cond:[{$ifNull:['$undertaking.acceptedat',false]},{$cond:[{$ifNull:['$undertaking.signedform.url',false]},'Signed form uploaded','Accepted - upload pending']},'Not accepted']}}}];
 if(filters.status)pipeline.push({$match:{undertakingstatus:filters.status}});
 const range=logic.range(b).createdAt;if(range)pipeline.push({$match:{'undertaking.acceptedat':range}});
 pipeline.push({$facet:{rows:[{$sort:{name:1,_id:1}},...(b.all===true?[]:[{$skip:page*25},{$limit:25}]),{$project:{name:1,email:1,regno:1,academicyear:1,program:1,programcode:1,semester:1,institution:1,undertakingstatus:1,acceptedat:'$undertaking.acceptedat',uploadedat:'$undertaking.uploadedat'}}],count:[{$count:'total'}],summary:[{$group:{_id:'$undertakingstatus',count:{$sum:1}}}],program:[{$group:{_id:'$programcode',count:{$sum:1}}}]}});
 const [r]=await User.aggregate(pipeline);res.json({rows:r.rows,total:r.count[0]?.total||0,summary:r.summary,program:r.program});
}));
router.get('/workflows',wrap('workflow',async(req,res,a)=>res.json(await Workflow.find({colid:a.colid}).sort({name:1}).lean())));
router.get('/approvers',wrap('workflow',async(req,res,a)=>{const regex=new RegExp(text(req.query.search).slice(0,100).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i');res.json(await User.find({colid:a.colid,role:{$not:/^Student$/i},$or:[{name:regex},{email:regex}]}).select('name email').sort({name:1}).limit(50).lean());}));
router.post('/workflow',wrap('workflow',async(req,res,a)=>{
 const b=req.body,name=text(b.name),codes=Array.isArray(b.programcodes)?[...new Set(b.programcodes.map(text).filter(Boolean))]:[];if(!name||name.length>200||!['Yes','No'].includes(b.active)||!Array.isArray(b.levels)||b.levels.length>15||!b.levels.length||codes.length>100)throw Error('Enter workflow name, active status and 1 to 15 approval levels');
 b.levels.forEach(l=>id(l.userid));const people=await User.find({colid:a.colid,_id:{$in:b.levels.map(l=>l.userid)},role:{$not:/^Student$/i}}).select('name email role status isdisabled').lean(),levels=logic.route({levels:b.levels},people,'');
 const values={name,academicyear:text(b.academicyear),programcodes:codes,active:b.active,levels,updatedby:a.email};let row;
 if(b.id){row=await Workflow.findOneAndUpdate({_id:id(b.id),colid:a.colid,revision:b.revision},{$set:values,$inc:{revision:1}},{new:true,runValidators:true}).lean();if(!row)throw conflict();}else row=await Workflow.create({colid:a.colid,...values});res.json({message:'Workflow saved; submitted requests retain their approval route',row});
}));
router.post('/workflows/delete',wrap('workflow',async(req,res,a)=>{
 const ids=req.body.ids;if(!Array.isArray(ids)||!ids.length||ids.length>100)throw Error('Select 1 to 100 workflows');ids.forEach(id);
 if(await Request.exists({colid:a.colid,workflowid:{$in:ids}}))throw Error('Referenced workflows cannot be deleted. Deactivate them instead');const r=await Workflow.deleteMany({colid:a.colid,_id:{$in:ids}});res.json({message:r.deletedCount+' unused workflows deleted'});
}));
router.post('/request/save',wrap('student',async(req,res,a)=>{
 const b=req.body,submit=b.submit===true,content=logic.incident(b,submit),key=text(b.requestkey);if(!key||key.length>100||!a.academicyear)throw Error('Invalid request key or missing student academic year');
 let old=b.id?await Request.findOne({_id:id(b.id),colid:a.colid,studentid:a._id}).lean():null;if(b.id&&!old)throw Error('Request not found');if(old&&(!['Draft','Rejected'].includes(old.status)||old.revision!==b.revision||old.academicyear!==a.academicyear))throw conflict();
 if(!old){const duplicate=await Request.findOne({colid:a.colid,studentid:a._id,requestkey:key}).lean();if(duplicate)return res.json({message:'Request already saved',row:duplicate});}
 const flow=await Workflow.findOne({_id:id(b.workflowid),colid:a.colid}).lean();if(!flow||!logic.eligible(flow,a))throw Error('Select an active workflow matching your academic year and program');if(flow.revision!==b.workflowrevision)throw conflict();
 const values={...content,workflowid:flow._id,workflowname:flow.name,workflowrevision:flow.revision,status:'Draft'},attempt=(old?.attempt||0)+(submit?1:0);
 if(submit){const people=await User.find({_id:{$in:flow.levels.map(l=>l.userid)},colid:a.colid,role:{$not:/^Student$/i}}).select('name email role status isdisabled').lean();values.levels=logic.route(flow,people,a._id);values.step=0;values.status='Pending approval';values.submittedat=new Date();values.currentreviewerid=values.levels[0].userid;values.currentreviewer=values.levels[0].email;}
const h=event(a,submit?'Submitted':'Draft saved',{attempt,snapshot:{...content,workflowname:flow.name,levels:values.levels||[]}});let row;
 if(old){row=await Request.findOneAndUpdate({_id:old._id,colid:a.colid,studentid:a._id,revision:old.revision,status:old.status},{$set:{...values,attempt},$inc:{revision:1},$push:{history:h}},{new:true,runValidators:true}).lean();if(!row)throw conflict();}
 else row=(await Request.create({colid:a.colid,...logic.profile(a),...values,requestkey:key,attempt,history:[h]})).toObject();
 const warning=submit?await notify(a,row.currentreviewer,'Anti-ragging request awaiting review',paths.review):false;res.json({message:(submit?'Request submitted for approval':'Draft saved')+(warning?'; notification delivery failed':''),row});
}));
function scope(a,view){const q={colid:a.colid};if(view==='student')q.studentid=a._id;if(view==='review')q.$or=[{currentreviewerid:String(a._id)},{history:{$elemMatch:{actorid:String(a._id),event:'Reviewed'}}}];if(['actions','actionReport'].includes(view))q.status={$in:['Approved','Closed']};if(view==='actionReport')q['action.recordedat']={$exists:true};return q;}
const requestViews=['student','review','actions','requestReport','actionReport'];
router.post('/requests/search',wrap(requestViews,async(req,res,a)=>{
const view=req.allowed.includes('student')?'student':text(req.body.view);if(!req.allowed.includes(view))return res.sendStatus(403);const b=req.body,range=logic.range(b);if(view==='actionReport'&&range.createdAt){range['action.date']=range.createdAt;delete range.createdAt;}const q={$and:[scope(a,view),logic.filters(b,logic.requestFields),range]};if(b.academicyear)q.$and.push({academicyear:text(b.academicyear)});
 if(view==='review')q.$and.push(b.tab==='Completed'?{history:{$elemMatch:{actorid:String(a._id),event:'Reviewed'}}}:{status:'Pending approval',currentreviewerid:String(a._id)});
const page=Math.max(0,Math.floor(Number(b.page)||0));const [r]=await Request.aggregate([{$match:q},{$facet:{rows:[{$sort:{createdAt:-1,_id:-1}},...(b.all===true?[]:[{$skip:page*25},{$limit:25}]),{$project:{description:0,persons:0,documents:0,history:0,levels:0}}],count:[{$count:'total'}],summary:[{$group:{_id:'$status',count:{$sum:1}}}],program:[{$group:{_id:'$programcode',count:{$sum:1}}}]}}]);res.json({rows:r.rows,total:r.count[0]?.total||0,summary:r.summary,program:r.program});
}));
router.get('/requests/:id',wrap(requestViews,async(req,res,a)=>{
const view=req.allowed.includes('student')?'student':text(req.query.view);if(!req.allowed.includes(view))return res.sendStatus(403);const row=await Request.findOne({_id:id(req.params.id),...scope(a,view)}).lean();if(!row)throw Error('Request not found or not assigned to you');res.json({row,institution:await institution(a,false),canreview:view==='review'&&row.status==='Pending approval'&&String(row.currentreviewerid)===String(a._id),canact:view==='actions'&&row.status==='Approved'&&String(row.studentid)!==String(a._id)});
}));
router.post('/requests/:id/review',wrap('review',async(req,res,a)=>{
 const b=req.body,row=await Request.findOne({_id:id(req.params.id),colid:a.colid}).lean();if(!row||row.revision!==b.revision)throw conflict();const next=logic.decision(row,a._id,b.decision),comment=logic.comment(b,b.decision==='Rejected');
 const updated=await Request.findOneAndUpdate({_id:row._id,colid:a.colid,revision:row.revision,status:'Pending approval',currentreviewerid:String(a._id)},{$set:next,$inc:{revision:1},$push:{history:event(a,'Reviewed',{...comment,attempt:row.attempt,level:row.step+1,decision:b.decision})}},{new:true,runValidators:true}).lean();if(!updated)throw conflict();
 await notify(a,updated.status==='Pending approval'?updated.currentreviewer:updated.email,'Anti-ragging request '+updated.status.toLowerCase(),updated.status==='Pending approval'?paths.review:'/student-anti-ragging-requests');res.json({message:'Review recorded',row:updated});
}));
router.post('/requests/:id/action',wrap('actions',async(req,res,a)=>{
 const row=await Request.findOne({_id:id(req.params.id),colid:a.colid}).lean();if(!row||row.revision!==req.body.revision)throw conflict();const values=logic.action(row,a,req.body);
 const updated=await Request.findOneAndUpdate({_id:row._id,colid:a.colid,revision:row.revision,status:'Approved'},{$set:values,$inc:{revision:1},$push:{history:event(a,'Action recorded',{text:values.action.text,documents:values.action.documents,attempt:row.attempt,snapshot:{actiondate:values.action.date,actionstatus:values.actionstatus}})}},{new:true,runValidators:true}).lean();if(!updated)throw conflict();await notify(a,row.email,'Anti-ragging action updated','/student-anti-ragging-requests');res.json({message:'Action taken saved',row:updated});
}));
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:20*1024*1024}}).single('file');
router.post('/upload',wrap(['student','review','actions'],async(req,res,a)=>{
 await new Promise((resolve,reject)=>upload(req,res,e=>e?reject(e):resolve()));const f=req.file;if(!f||!['application/pdf','image/png','image/jpeg'].includes(f.mimetype))throw Error('Upload PDF, PNG or JPG up to 20 MB');
 const cfg=await require('../Models/awsconfig').findOne({colid:a.colid,type:/^aws$/i,default:/^yes$/i}).lean();if(!cfg?.bucket||!cfg.region||!cfg.username||!cfg.password)throw Error('Configure default AWS storage for this institution');
 const key=a.colid+'/anti-ragging/'+require('crypto').randomUUID()+({ 'application/pdf':'.pdf','image/png':'.png','image/jpeg':'.jpg'}[f.mimetype]);
 await new(require('aws-sdk').S3)({region:cfg.region,accessKeyId:cfg.username,secretAccessKey:cfg.password}).putObject({Bucket:cfg.bucket,Key:key,Body:f.buffer,ContentType:f.mimetype}).promise();res.json({name:f.originalname,url:'https://'+cfg.bucket+'.s3.'+cfg.region+'.amazonaws.com/'+key});
}));
module.exports=router;

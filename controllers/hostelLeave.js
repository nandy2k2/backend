const router = require('express').Router(), jwt = require('jsonwebtoken'), mongoose = require('mongoose'), multer = require('multer');
const { randomUUID } = require('node:crypto');
const { Workflow, Application, Upload, Lock } = require('../Models/hostelleaveds');
const User = require('../Models/user'), Assignment = require('../Models/hostelbedassignmentmapds');
const logic = require('../services/hostelLeave');
const paths = { workflow:'/hostel-leave-workflow', review:'/hostel-leave-approvals', report:'/hostel-leave-report' };
const profile = 'name email role status isdisabled colid regno phone institution academicyear program programcode semester section';
const oid = value => { if (typeof value !== 'string' || !mongoose.isValidObjectId(value)) throw Error('Invalid record'); return value; };
const conflict = () => Object.assign(Error('The application changed or was already processed. Reload before continuing.'),{status:409});
async function tx(fn) { const s = await mongoose.startSession(); try { return await s.withTransaction(()=>fn(s)); } finally { await s.endSession(); } }
async function prepareLock(key) { await Lock.updateOne({_id:key},{$setOnInsert:{version:0}},{upsert:true}); }
async function can(actor, view) {
  if (/^Sysadmin$/i.test(actor.role)) return true;
  if (await require('../Models/userPageExclusion').exists({colid:actor.colid,userid:actor._id,role:actor.role,denied:paths[view]})) return false;
  return /^All$/i.test(actor.role) || await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path:paths[view],access:'Allow'}) || await require('../services/additionalAccess').hasPage(actor,paths[view]);
}
const wrap = (views, fn) => async (req,res) => {
  let token;
  try { token = jwt.verify((req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET); } catch { return res.sendStatus(401); }
  try {
    if (token.purpose) return res.sendStatus(401);
    const login = await require('../services/linkedInstitutionSession').actor(token); if (!login) return res.sendStatus(401);
    const person = await User.findOne({_id:login._id,colid:login.authenticationcolid||login.colid}).select(profile).lean();
    if (!person || person.status === 0 || /^yes$/i.test(person.isdisabled||'')) return res.sendStatus(403);
    const actor = {...person,colid:login.colid}, view = views.length === 1 ? views[0] : logic.text(req.query.view||req.body?.view);
    if (!views.includes(view)) return res.sendStatus(403);
    if (/^Student$/i.test(actor.role)) { if (view !== 'student' || Number(login.authenticationcolid||actor.colid) !== Number(actor.colid)) return res.sendStatus(403); }
    else if (view === 'student' || !await can(actor,view)) return res.sendStatus(403);
    res.set('Cache-Control','no-store'); await fn(req,res,actor,view);
  } catch (error) { res.status(error.status || (error.code === 11000 ? 409 : 400)).json({message:error.code === 11000 ? 'This record was saved concurrently. Reload before continuing.' : error.message}); }
};
const event = (a,action,extra={}) => ({action,actorid:String(a._id),actor:a.name,email:a.email,date:new Date(),...extra});
const scope = (actor,view) => ({colid:actor.colid,...(view === 'student' ? {studentid:actor._id} : view === 'review' ? {$or:[{'levels.userid':String(actor._id)},{'history.actorid':String(actor._id)}]} : {})});
async function notify(actor,recipient,title,link) { try { await require('../Models/userinboxnotification').create({colid:actor.colid,recipient,title,text:'Open Hostel leave application for details.',link}); } catch { /* Approval history is the source of truth. */ } }
async function attachments(ids, actor, kind, requestkey, applicationid, session) {
  if (!Array.isArray(ids) || ids.length > (kind === 'consent' ? 3 : 10) || new Set(ids).size !== ids.length) throw Error('Select valid uploaded documents');
  ids.forEach(oid); if (!ids.length) return [];
  const rows = await Upload.find({_id:{$in:ids},colid:actor.colid,ownerid:actor._id,kind,...(kind === 'review' ? {applicationid} : {requestkey})}).session(session).lean();
  if (rows.length !== ids.length) throw Error('A document does not belong to this application or upload category');
  return ids.map(id=>{const row=rows.find(r=>String(r._id)===id);return {id:row._id,name:row.name,url:row.url};});
}
router.get('/options',wrap(['student','workflow','review','report'],async(req,res,a)=>res.json({reasons:logic.reasons,fields:logic.fields,workflowready:Boolean(await Workflow.exists({colid:a.colid,active:'Yes'}))})));
router.get('/mine',wrap(['student'],async(req,res,a)=>res.json({student:a,rows:await Application.find({colid:a.colid,studentid:a._id}).select('-history -levels').sort({createdAt:-1}).lean()})));
router.get('/workflows',wrap(['workflow'],async(req,res,a)=>res.json({rows:await Workflow.find({colid:a.colid}).sort({createdAt:-1}).lean()})));
router.get('/approvers',wrap(['workflow'],async(req,res,a)=>{
  const search = new RegExp(logic.text(req.query.search).slice(0,100).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i');
  res.json({rows:await User.find({colid:a.colid,role:{$not:/^Student$/i},status:{$ne:0},isdisabled:{$not:/^yes$/i},$or:[{name:search},{email:search}]}).select('name email').sort({name:1}).limit(50).lean()});
}));
router.post('/workflow',wrap(['workflow'],async(req,res,a)=>{
  const b=req.body,name=logic.text(b.name); if (!name || name.length>200 || !['Yes','No'].includes(b.active) || !Array.isArray(b.levels) || !b.levels.length || b.levels.length>15) throw Error('Enter workflow name, active status and 1 to 15 approval levels');
  b.levels.forEach(l=>oid(l.userid)); await Workflow.init();const key='workflow:'+a.colid;await prepareLock(key);let row;
  await tx(async s=>{
    await Lock.updateOne({_id:key},{$inc:{version:1}},{session:s});
    const people=await User.find({colid:a.colid,_id:{$in:b.levels.map(l=>l.userid)}}).select('name email role status isdisabled').session(s).lean(),levels=logic.route({levels:b.levels},people,'');
    if (b.active==='Yes') await Workflow.updateMany({colid:a.colid,active:'Yes',...(b.id?{_id:{$ne:oid(b.id)}}:{})},{$set:{active:'No'},$inc:{revision:1}},{session:s});
    if (b.id) {row=await Workflow.findOneAndUpdate({_id:oid(b.id),colid:a.colid,revision:b.revision},{$set:{name,active:b.active,levels},$inc:{revision:1}},{session:s,new:true,runValidators:true});if(!row)throw conflict();}
    else [row]=await Workflow.create([{colid:a.colid,name,active:b.active,levels}],{session:s});
  });res.json({message:'Workflow saved. Submitted leave applications retain their approval route.',row});
}));
router.post('/save',wrap(['student'],async(req,res,a)=>{
  const b=req.body,values=logic.form(b),requestkey=logic.text(b.requestkey);if(!requestkey||requestkey.length>100)throw Error('Missing application identity');
  await Application.init();const key=`student:${a.colid}:${a._id}`;await prepareLock(key);let row,repeated=false;
  await tx(async s=>{
    await Lock.updateOne({_id:key},{$inc:{version:1}},{session:s});
    row=b.id?await Application.findOne({_id:oid(b.id),colid:a.colid,studentid:a._id}).session(s):null;
    if(b.id&&(!row||!['Draft','Rejected'].includes(row.status)||row.revision!==b.revision||row.requestkey!==requestkey))throw conflict();
    if(!row){const old=await Application.findOne({colid:a.colid,studentid:a._id,requestkey}).session(s);if(old){row=old;repeated=true;return;}}
    const documents=await attachments(b.documents||[],a,'supporting',requestkey,null,s),parentconsent=await attachments(b.parentconsent||[],a,'consent',requestkey,null,s);
    if(b.submit===true&&!parentconsent.length)throw Error('Upload parent consent before submitting');
    const identity=require('../services/hostelApplication').identity(a),assignment=await Assignment.findOne({colid:a.colid,...identity,status:'Active'}).session(s).lean();
    row=row||new Application({colid:a.colid,studentid:a._id,requestkey});
    Object.assign(row,values,Object.fromEntries(['email','phone','regno','institution','academicyear','program','programcode','semester','section'].map(k=>[k,a[k]||''])),{student:a.name,documents,parentconsent,assignmentid:assignment?._id,buildingname:assignment?.buildingname||'',block:assignment?.block||'',floor:assignment?.floor||'',roomno:assignment?.roomno||'',roomtype:assignment?.roomtype||'',bedno:assignment?.bedno,status:'Draft',currentreviewerid:'',currentreviewer:''});
    if(b.submit===true){
      if(await Application.exists({colid:a.colid,studentid:a._id,_id:{$ne:row._id},status:{$in:['Pending approval','Approved']},from:{$lte:values.to},to:{$gte:values.from}}).session(s))throw Error('A pending or approved hostel leave already overlaps these dates');
      const flow=await Workflow.findOne({colid:a.colid,active:'Yes'}).session(s).lean();if(!flow)throw Error('No active hostel leave approval workflow is configured');
      const people=await User.find({colid:a.colid,_id:{$in:flow.levels.map(l=>l.userid)}}).select('name email role status isdisabled').session(s).lean();
      const levels=logic.route(flow,people,a._id);const changed=await Workflow.updateOne({_id:flow._id,colid:a.colid,revision:flow.revision,active:'Yes'},{$inc:{uses:1}},{session:s});if(!changed.matchedCount)throw conflict();
      Object.assign(row,{workflowid:flow._id,workflowname:flow.name,levels,step:0,status:'Pending approval',currentreviewerid:levels[0].userid,currentreviewer:levels[0].email,submittedat:new Date()});row.attempt++;
    }
    row.revision++;row.history.push(event(a,b.submit===true?'Submitted':'Draft saved',{attempt:row.attempt,snapshot:{...values,documents,parentconsent,workflowname:row.workflowname,levels:row.levels}}));await row.save({session:s});
  });
  if(b.submit===true&&!repeated)await notify(a,row.currentreviewer,'Hostel leave awaiting approval',paths.review);
  res.json({message:repeated?'Application was already saved':b.submit===true?'Hostel leave submitted':'Draft saved',row});
}));
router.get('/applications/:id',wrap(['student','review','report'],async(req,res,a,view)=>{
  const row=await Application.findOne({_id:oid(req.params.id),...scope(a,view)}).lean();if(!row)return res.status(404).json({message:'Application is not available to you'});
  res.json({row,canreview:view==='review'&&row.status==='Pending approval'&&row.currentreviewerid===String(a._id)});
}));
router.post('/cancel',wrap(['student'],async(req,res,a)=>{
  const row=await Application.findOneAndUpdate({_id:oid(req.body.id),colid:a.colid,studentid:a._id,revision:req.body.revision,status:{$in:['Draft','Rejected','Pending approval']}},{$set:{status:'Cancelled',currentreviewerid:'',currentreviewer:''},$inc:{revision:1},$push:{history:event(a,'Cancelled')}},{new:true});if(!row)throw conflict();res.json({message:'Hostel leave cancelled',row});
}));
router.post('/review',wrap(['review'],async(req,res,a)=>{
  const b=req.body,comments=logic.text(b.comments);if(comments.length>10000||b.decision==='Rejected'&&!comments)throw Error('Enter rejection comments (up to 10000 characters)');let row;
  await tx(async s=>{
    row=await Application.findOne({_id:oid(b.id),colid:a.colid}).session(s);if(!row||row.revision!==b.revision)throw conflict();
    const next=logic.approval(row.toObject(),a._id,b.decision),documents=await attachments(b.documents||[],a,'review','',row._id,s);
    row.history.push(event(a,'Reviewed',{attempt:row.attempt,level:row.step+1,decision:b.decision,comments,documents}));Object.assign(row,next);row.revision++;await row.save({session:s});
  });
  await notify(a,row.status==='Pending approval'?row.currentreviewer:row.email,'Hostel leave '+row.status.toLowerCase(),row.status==='Pending approval'?paths.review:'/student-hostel-leave');
  res.json({message:row.status==='Approved'?'Hostel leave approved':row.status==='Rejected'?'Hostel leave rejected':'Review recorded; sent to next approval level',row,canreview:row.status==='Pending approval'&&row.currentreviewerid===String(a._id)});
}));
router.post('/search',wrap(['review','report'],async(req,res,a,view)=>{
  const b=req.body,clauses=[scope(a,view),logic.filters(b)];
  if(view==='review')clauses.push(b.tab==='Completed'?{history:{$elemMatch:{action:'Reviewed',actorid:String(a._id)}}}:{status:'Pending approval',currentreviewerid:String(a._id)});
  const query={$and:clauses},page=Math.max(0,Math.floor(Number(b.page)||0));
  const matched=await Application.find(query).select('status days programcode reason buildingname').lean(),total=matched.length;
  let find=Application.find(query).select('-history -levels -documents -parentconsent').sort({createdAt:-1,_id:-1});if(b.all!==true)find=find.skip(page*25).limit(25);
  res.json({rows:await find.lean(),total,summary:logic.summary(matched)});
}));
router.post('/values',wrap(['review','report'],async(req,res,a,view)=>{
  const field=req.body.field;if(!Object.hasOwn(logic.fields,field))throw Error('Invalid filter field');
  res.json({values:(await Application.distinct(field,scope(a,view))).filter(v=>v!==undefined&&v!==null&&v!=='').map(String).sort()});
}));
async function aws(colid, region) {
  const config=await require('../Models/awsconfig').findOne({colid,type:/^aws$/i,default:/^yes$/i}).lean();
  if(!config?.bucket||!config.region||!config.username||!config.password)throw Error('Configure default AWS storage for this institution');
  return {config,client:new(require('aws-sdk').S3)({region:region||config.region,accessKeyId:config.username,secretAccessKey:config.password})};
}
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:20*1024*1024,files:1,fields:5}}).single('file');
router.post('/upload',wrap(['student','review'],async(req,res,a,view)=>{
  await new Promise((resolve,reject)=>upload(req,res,error=>error?reject(error):resolve()));
  const f=req.file,kind=req.body.kind,requestkey=logic.text(req.body.requestkey),types={'application/pdf':'.pdf','image/png':'.png','image/jpeg':'.jpg','application/msword':'.doc','application/vnd.openxmlformats-officedocument.wordprocessingml.document':'.docx'};
  if(!f||!types[f.mimetype])throw Error('Upload PDF, Word, PNG or JPG up to 20 MB');
  let applicationid;
  if(view==='student'){
    if(!['supporting','consent'].includes(kind)||!requestkey||requestkey.length>100)throw Error('Invalid student upload category');
    const old=await Application.findOne({colid:a.colid,studentid:a._id,requestkey}).select('status').lean();if(old&&!['Draft','Rejected'].includes(old.status))throw Error('Submitted applications cannot be edited');
  }else{
    if(kind!=='review')throw Error('Invalid approval upload category');applicationid=oid(req.body.applicationid);
    if(!await Application.exists({_id:applicationid,colid:a.colid,status:'Pending approval',currentreviewerid:String(a._id)}))throw Error('This application is not assigned to your approval level');
  }
  const {config,client}=await aws(a.colid),key=`${a.colid}/hostel-leave/${randomUUID()}${types[f.mimetype]}`,name=String(f.originalname||'Document').replace(/[\\/\r\n]/g,'_').slice(0,200);
  await client.putObject({Bucket:config.bucket,Key:key,Body:f.buffer,ContentType:f.mimetype}).promise();let row;
  try{row=await Upload.create({colid:a.colid,ownerid:a._id,requestkey,applicationid,kind,name,key,bucket:config.bucket,region:config.region,mimetype:f.mimetype,bytes:f.size,url:`https://${config.bucket}.s3.${config.region}.amazonaws.com/${key}`});}
  catch(error){await client.deleteObject({Bucket:config.bucket,Key:key}).promise().catch(()=>{});throw error;}
  res.json({id:row._id,name:row.name,url:row.url});
}));
router.get('/files/:id',wrap(['student','review','report'],async(req,res,a,view)=>{
  const file=await Upload.findOne({_id:oid(req.params.id),colid:a.colid}).lean();if(!file)return res.sendStatus(404);
  const refs={$or:[{'documents.id':file._id},{'parentconsent.id':file._id},{'history.documents.id':file._id},{'history.snapshot.documents.id':file._id},{'history.snapshot.parentconsent.id':file._id}]};
  const attached=await Application.exists({$and:[scope(a,view),refs]});
  const ownDraft=String(file.ownerid)===String(a._id)&&(view==='student'&&file.kind!=='review'||view==='review'&&file.kind==='review'&&await Application.exists({_id:file.applicationid,colid:a.colid,status:'Pending approval',currentreviewerid:String(a._id)}));
  if(!attached&&!ownDraft)return res.sendStatus(403);
  const {client}=await aws(a.colid,file.region);res.json({url:await client.getSignedUrlPromise('getObject',{Bucket:file.bucket,Key:file.key,Expires:300,ResponseContentDisposition:`inline; filename*=UTF-8''${encodeURIComponent(file.name)}`})});
}));
module.exports=router;
module.exports.testing={scope,can,attachments,wrap};

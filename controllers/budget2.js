const router=require('express').Router(),mongoose=require('mongoose'),jwt=require('jsonwebtoken'),crypto=require('crypto'),multer=require('multer');
const {Budget,Category,Workflow,Request,CategoryLock,Edit}=require('../Models/budget2ds'),User=require('../Models/user'),Institution=require('../Models/academicmasterinstitutionds'),logic=require('../services/budget2');
const views=Object.keys(logic.paths),id=v=>{if(typeof v!=='string'||!mongoose.isValidObjectId(v))throw Error('Select a valid record.');return v;};
const conflict=()=>Object.assign(Error('The record changed or was already processed. Reload and retry.'),{status:409});
let indexReady;
function ensureIndexes(){if(!indexReady)indexReady=Promise.all([Budget,Category,Workflow,Request,CategoryLock,Edit].map(model=>model.init())).catch(error=>{indexReady=null;throw error;});return indexReady;}
async function transaction(fn){const session=await mongoose.startSession();try{return await session.withTransaction(()=>fn(session));}finally{await session.endSession();}}
async function can(actor,view){if(/^Sysadmin$/i.test(actor.role))return true;if(await require('../Models/userPageExclusion').exists({colid:actor.colid,userid:actor._id,role:actor.role,denied:logic.paths[view]}))return false;return /^All$/i.test(actor.role)||await require('../Models/menuaccessds').exists({colid:actor.colid,role:actor.role,path:logic.paths[view],access:'Allow'})||await require('../services/additionalAccess').hasPage(actor,logic.paths[view]);}
const wrap=(keys,fn)=>async(req,res)=>{
 let token;try{token=jwt.verify(String(req.get('authorization')||'').replace(/^Bearer\s+/i,''),process.env.JWT_SECRET);}catch{return res.sendStatus(401);}
 try{
  if(token.purpose||typeof token.user!=='string')return res.sendStatus(401);
  const login=await require('../services/linkedInstitutionSession').actor(token);if(!login)return res.sendStatus(401);
  const person=await User.findOne({_id:login._id,colid:login.authenticationcolid||login.colid}).select('name email role institution department status isdisabled').lean();
  if(!person||/^Student$/i.test(person.role)||person.status===0||/^yes$/i.test(person.isdisabled||''))return res.sendStatus(403);
  const actor={...person,colid:login.colid},view=logic.text(req.query.view||req.body?.view);
  if(!keys.includes(view)||!await can(actor,view))return res.sendStatus(403);
  req.view=view;res.set('Cache-Control','no-store');if(req.method==='POST')await ensureIndexes();await fn(req,res,actor);
 }catch(e){const status=e.code===11000?409:e.status||400;res.status(status).json({message:e.code===11000?'A matching record or active workflow already exists. Reload before continuing.':/Transaction numbers|replica set|mongos/i.test(e.message)?'Budget 2 requires a transaction-capable MongoDB replica set. No unsafe fallback is performed.':e.message});}
};
const event=(a,action,extra={})=>({action,date:new Date(),actorid:String(a._id),actor:a.name,email:a.email,...extra});
async function actorInstitution(a,session){const q=Institution.find({colid:a.colid});if(session)q.session(session);const rows=await q.lean(),key=logic.text(a.institution).toLowerCase();const found=rows.filter(r=>[r.institution,r.institutioncode,r.shortname].some(v=>logic.text(v).toLowerCase()===key&&key));if(found.length!==1||!logic.text(a.department))throw Error('Your User profile must have a department and an institution matching exactly one Institution master entry.');return found[0];}
async function activeBudget(a,budgetid,session){const q=Budget.findOne({_id:id(budgetid),colid:a.colid,active:'Yes'});if(session)q.session(session);const row=await q.lean();if(!row)throw Error('Select an active budget.');return row;}
async function route(a,kind,institutionid,owner,session){
 const flow=await Workflow.findOne({colid:a.colid,kind,institutionid:kind==='Institution'?institutionid:'',active:'Yes'}).session(session).lean();
 if(!flow)throw Error(`Configure the active ${kind.toLowerCase()} workflow first.`);
 const users=await User.find({colid:a.colid,_id:{$in:flow.levels.flatMap(l=>l.approvers.map(p=>p.userid))}}).select('name email role status isdisabled').session(session).lean();
 const levels=logic.levels(flow,users,owner);const changed=await Workflow.updateOne({_id:flow._id,colid:a.colid,revision:flow.revision},{$inc:{locks:1}},{session});if(!changed.matchedCount)throw conflict();return levels;
}
async function touchCategory(a,budgetid,institutionid,categoryid,session,close=false){const row=await CategoryLock.findOneAndUpdate({colid:a.colid,budgetid,institutionid,categoryid},{$inc:{version:1},...(close?{$set:{closed:true}}:{})},{upsert:true,new:true,session});if(!close&&row.closed)throw Error('This institution/category is approved and locked. Request edit approval for the existing line instead of adding a new request.');}
async function categories(a,payload,session){const category=await Category.findOne({_id:id(payload.categoryid),colid:a.colid,parentid:'',active:'Yes'}).session(session).lean();const subcategory=await Category.findOne({_id:id(payload.subcategoryid),colid:a.colid,parentid:payload.categoryid,active:'Yes'}).session(session).lean();if(!category||!subcategory)throw Error('Select an active category and its matching subcategory.');return {categoryid:String(category._id),category:category.name,subcategoryid:String(subcategory._id),subcategory:subcategory.name};}
async function notify(a,recipients,title,link){for(const recipient of [...new Set(recipients.filter(Boolean))])try{await require('../Models/userinboxnotification').create({colid:a.colid,recipient,title,text:'A Budget 2 request was updated. Open the protected page for details.',link});}catch{/* Approval history is authoritative if notification delivery fails. */}}
const currentEmails=line=>(line.stage==='Institution'?line.institutionLevels:line.universityLevels)?.[line.step]?.approvers?.map(p=>p.email)||[];
router.get('/options',wrap(views,async(req,res,a)=>{
 const [budgets,categories,institutions,years]=await Promise.all([Budget.find({colid:a.colid}).sort({createdAt:-1}).lean(),Category.find({colid:a.colid}).sort({name:1}).lean(),Institution.find({colid:a.colid}).select('institution institutioncode shortname').sort({institution:1}).lean(),require('../Models/mprograms').distinct('year',{colid:a.colid})]);
 let institution=null,warning='';try{institution=await actorInstitution(a);}catch(e){warning=e.message;}
 res.json({budgets,categories,institutions,years:[...new Set([...years,...budgets.map(b=>b.academicyear)])].filter(Boolean).sort().reverse(),me:{name:a.name,email:a.email,department:a.department||'',institution:institution?.institution||a.institution||'',institutionid:institution?String(institution._id):'',warning}});
}));
router.get('/approvers',wrap(['institutionWorkflow','universityWorkflow','reapprovalWorkflow'],async(req,res,a)=>{
 const search=logic.text(req.query.search).slice(0,100).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');res.json(await User.find({colid:a.colid,role:{$not:/^Student$/i},$or:[{name:{$regex:search,$options:'i'}},{email:{$regex:search,$options:'i'}}]}).select('name email role institution department').sort({name:1}).limit(50).lean());
}));
router.post('/master',wrap(['budget','category','subcategory'],async(req,res,a)=>{
 const b=req.body,name=logic.text(b.name);if(!name||name.length>200||!['Yes','No'].includes(b.active))throw Error('Enter a name up to 200 characters and select Active.');
 let values={name,active:b.active,user:a.email},Model=req.view==='budget'?Budget:Category;
 if(req.view==='budget'){if(!logic.text(b.academicyear)||!logic.date(b.startdate)||!logic.date(b.enddate)||b.startdate>b.enddate)throw Error('Select academic year and valid budget start/end dates.');Object.assign(values,{academicyear:logic.text(b.academicyear),startdate:b.startdate,enddate:b.enddate});}
 else{values.parentid=req.view==='subcategory'?id(b.parentid):'';if(values.parentid&&!await Category.exists({_id:values.parentid,colid:a.colid,parentid:''}))throw Error('Select a parent category.');}
 let row;
 if(b.id){const old=await Model.findOne({_id:id(b.id),colid:a.colid}).lean();if(!old||old.revision!==b.revision)throw conflict();if(req.view==='category'&&old.parentid||req.view==='subcategory'&&!old.parentid)throw Error('This master does not belong to the selected page.');const used=req.view==='budget'?await Request.exists({colid:a.colid,budgetid:b.id}):await Request.exists({colid:a.colid,[req.view==='category'?'lines.categoryid':'lines.subcategoryid']:b.id});
  if(used&&Object.keys(values).filter(k=>!['active','user'].includes(k)).some(k=>values[k]!==old[k]))throw Error('Referenced masters cannot be renamed or reassigned. You may deactivate them or create a new master.');
  row=await Model.findOneAndUpdate({_id:b.id,colid:a.colid,revision:b.revision},{$set:values,$inc:{revision:1}},{new:true,runValidators:true});if(!row)throw conflict();
 }else row=await Model.create({colid:a.colid,...values});res.json({row,message:'Master saved.'});
}));
const kinds={institutionWorkflow:'Institution',universityWorkflow:'University',reapprovalWorkflow:'Reapproval'};
router.get('/workflows',wrap(Object.keys(kinds),async(req,res,a)=>res.json(await Workflow.find({colid:a.colid,kind:kinds[req.view]}).sort({institution:1,name:1}).lean())));
router.post('/workflows',wrap(Object.keys(kinds),async(req,res,a)=>{
 const b=req.body,kind=kinds[req.view],name=logic.text(b.name);if(!name||name.length>200||!['Yes','No'].includes(b.active)||!Array.isArray(b.levels)||!b.levels.length||b.levels.length>20)throw Error('Enter a workflow name and 1 to 20 approval levels.');
 let institutionid='',institution='';if(kind==='Institution'){const master=await Institution.findOne({_id:id(b.institutionid),colid:a.colid}).lean();if(!master)throw Error('Select an institution from Institution master.');institutionid=String(master._id);institution=master.institution;}
 const users=await User.find({colid:a.colid,_id:{$in:b.levels.flatMap(l=>(l.approvers||[]).map(p=>id(p.userid)))}}).select('name email role status isdisabled').lean();const levels=logic.levels({active:'Yes',levels:b.levels},users);
 const values={kind,name,institutionid,institution,active:b.active,levels,user:a.email};let row;
 if(b.id){row=await Workflow.findOneAndUpdate({_id:id(b.id),colid:a.colid,kind,revision:b.revision},{$set:values,$inc:{revision:1}},{new:true,runValidators:true});if(!row)throw conflict();}else row=await Workflow.create({colid:a.colid,...values});res.json({row,message:'Workflow saved. Existing submissions retain their captured route.'});
}));
router.post('/submit',wrap(['request'],async(req,res,a)=>{
 const b=req.body,requestkey=logic.text(b.requestkey);if(!requestkey||requestkey.length>100||!Array.isArray(b.lines)||!b.lines.length||b.lines.length>100)throw Error('Add 1 to 100 budget lines and a request identity.');const note=logic.comment(b),keys=b.lines.map(l=>l.categoryid+':'+l.subcategoryid);if(new Set(keys).size!==keys.length)throw Error('Combine duplicate category/subcategory lines in this request.');let saved,existing=false;
 await transaction(async session=>{
  const duplicate=await Request.findOne({colid:a.colid,owner:String(a._id),requestkey}).session(session).lean();if(duplicate){saved=duplicate;existing=true;return;}
  const budget=await activeBudget(a,b.budgetid,session),institution=await actorInstitution(a,session),institutionid=String(institution._id);
  const institutionLevels=await route(a,'Institution',institutionid,a._id,session),universityLevels=await route(a,'University','',a._id,session),lines=[];
  for(const line of b.lines){const cat=await categories(a,line,session);await touchCategory(a,String(budget._id),institutionid,cat.categoryid,session);lines.push({...cat,amount:logic.amount(line.amount),...logic.comment(line),status:'Pending',stage:'Institution',step:0,institutionLevels,universityLevels,history:[event(a,'Submitted',{...note,attempt:1,snapshot:{amount:logic.amount(line.amount),...cat}})]});}
  saved=(await Request.create([{colid:a.colid,budgetid:String(budget._id),budgetname:budget.name,academicyear:budget.academicyear,requestkey,owner:String(a._id),requester:a.name,email:a.email,institutionid,institution:institution.institution,department:logic.text(a.department),...note,lines}],{session}))[0];
 });if(!existing)await notify(a,currentEmails(saved.lines[0]),'Budget awaiting institution approval',logic.paths.institution);res.json({message:existing?'This request was already submitted.':'Budget submitted and locked.',requestid:saved._id});
}));
function maySee(req,a,row){if(['request','edit'].includes(req.view))return String(row.owner)===String(a._id);if(req.view==='institution')return logic.text(row.institution).toLowerCase()===logic.text(a.institution).toLowerCase()||row.lines.some(l=>l.institutionLevels.some(level=>level.approvers.some(p=>p.userid===String(a._id))));return true;}
router.get('/requests/:id',wrap(['request','institution','university','bulk','edit','editReview','analysis'],async(req,res,a)=>{
 const row=await Request.findOne({_id:id(req.params.id),colid:a.colid}).lean();if(!row||!maySee(req,a,row))return res.sendStatus(404);if(req.view==='editReview'&&!await Edit.exists({colid:a.colid,requestid:req.params.id,'levels.approvers.userid':String(a._id)}))return res.sendStatus(404);res.json({row,edits:await Edit.find({colid:a.colid,requestid:req.params.id}).sort({createdAt:-1}).lean()});
}));
router.post('/search',wrap(['request','institution','university','bulk','edit','analysis'],async(req,res,a)=>{
 const budgetid=id(req.body.budgetid),query={colid:a.colid,budgetid};if(['request','edit'].includes(req.view))query.owner=String(a._id);
 const requests=await Request.find(query).select('budgetid budgetname academicyear owner requester email institutionid institution department createdAt revision lines._id lines.categoryid lines.category lines.subcategoryid lines.subcategory lines.amount lines.approvedAmount lines.status lines.stage lines.step lines.attempt lines.editPermit lines.institutionLevels lines.universityLevels lines.history.stage lines.history.action').sort({createdAt:-1}).lean();let rows=requests.filter(r=>maySee(req,a,r)).flatMap(logic.flatten);
 if(req.view==='analysis')rows=rows.filter(r=>r.approvedAmount!==null&&r.approvedAmount!==undefined).map(r=>({...r,currentAmount:r.amount,amount:r.approvedAmount}));
 rows=logic.filters(rows,req.body.filters);
 const options=Object.fromEntries(logic.fields.map(f=>[f,[...new Set(rows.map(r=>String(r[f]||'')))].filter(Boolean).sort()]));
 const stage=req.view==='institution'?'Institution':'University';const result=rows.map(row=>{const canreview=logic.canReview(row,a._id,stage);const {institutionLevels,universityLevels,...rest}=row;return {...rest,canreview};});
 res.json({rows:result,options,summary:logic.summary(result),institutions:logic.group(result,'institution'),categories:logic.group(result,'category'),departments:logic.group(result,'department')});
}));
router.post('/review',wrap(['institution','university','bulk'],async(req,res,a)=>{
 const b=req.body,note=logic.comment(b,b.decision==='Rejected');if(!['Approved','Rejected'].includes(b.decision)||!Array.isArray(b.items)||!b.items.length||b.items.length>100)throw Error('Select 1 to 100 lines and an approval decision.');const unique=new Set(b.items.map(i=>id(i.requestid)+':'+id(i.lineid)));if(unique.size!==b.items.length)throw Error('Duplicate line selection.');const stage=req.view==='institution'?'Institution':'University',notifications=[];
 await transaction(async session=>{
  notifications.length=0;
  for(const requestid of [...new Set(b.items.map(i=>i.requestid))].sort()){
   const row=await Request.findOne({_id:requestid,colid:a.colid}).session(session);const selected=b.items.filter(i=>i.requestid===requestid);if(!row||selected.some(i=>i.revision!==row.revision))throw conflict();
   for(const selectedLine of selected){const line=row.lines.id(selectedLine.lineid);if(!line||row.owner===String(a._id))throw Error('Self approval is not allowed.');const next=logic.decision(line.toObject(),a._id,stage,b.decision);line.history.push(event(a,b.decision,{...note,stage,level:line.step+1,attempt:line.attempt,snapshot:{amount:line.amount,category:line.category,subcategory:line.subcategory}}));Object.assign(line,next);
    if(line.status==='Approved'){await touchCategory(a,row.budgetid,row.institutionid,line.categoryid,session,true);line.approvedAmount=line.amount;line.approvedAt=new Date();line.approvedSnapshot={amount:line.amount,comment:line.comment,files:line.files,attempt:line.attempt};}
    notifications.push({recipients:line.status==='Pending'?currentEmails(line):[row.email],title:'Budget '+line.status.toLowerCase(),link:line.status==='Pending'?logic.paths[line.stage==='Institution'?'institution':'university']:logic.paths.request});
   }
   row.revision++;await row.save({session});
  }
 });for(const n of notifications)await notify(a,n.recipients,n.title,n.link);res.json({message:`${b.items.length} selected budget lines processed.`,count:b.items.length});
}));
router.post('/edit-request',wrap(['edit','request'],async(req,res,a)=>{
 const b=req.body,note=logic.comment(b,true);let edit;
 await transaction(async session=>{
  const row=await Request.findOne({_id:id(b.requestid),colid:a.colid,owner:String(a._id)}).session(session);if(!row||row.revision!==b.revision)throw conflict();const line=row.lines.id(id(b.lineid));if(!line||!logic.editAllowed(line))throw Error('Only a submitted line without an existing edit permit can request changes.');
  const levels=await route(a,'Reapproval','',a._id,session);
  edit=(await Edit.create([{colid:a.colid,requestid:String(row._id),lineid:String(line._id),...Object.fromEntries(['budgetid','budgetname','academicyear','owner','requester','email','institutionid','institution','department'].map(k=>[k,row[k]])),...Object.fromEntries(['categoryid','category','subcategoryid','subcategory'].map(k=>[k,line[k]])),amount:line.amount,...note,status:'Pending',levels,lineAttempt:line.attempt,history:[event(a,'Edit requested',note)]}],{session}))[0];line.history.push(event(a,'Edit requested',{...note,snapshot:{editid:String(edit._id)}}));row.revision++;await row.save({session});
 });await notify(a,edit.levels[0].approvers.map(p=>p.email),'Budget edit permission requested',logic.paths.editReview);res.json({message:'Edit request submitted. The budget remains locked.',row:edit});
}));
router.get('/edits',wrap(['edit','editReview'],async(req,res,a)=>{const q={colid:a.colid};if(req.view==='edit')q.owner=String(a._id);else q['levels.approvers.userid']=String(a._id);const rows=await Edit.find(q).sort({createdAt:-1}).lean();res.json(rows.map(r=>({...r,canreview:r.status==='Pending'&&r.owner!==String(a._id)&&r.levels[r.step]?.approvers.some(p=>p.userid===String(a._id))})));}));
router.post('/edits/:id/review',wrap(['editReview'],async(req,res,a)=>{
 const b=req.body,note=logic.comment(b,b.decision==='Rejected');if(!['Approved','Rejected'].includes(b.decision))throw Error('Select an approval decision.');let result;
 await transaction(async session=>{
  const edit=await Edit.findOne({_id:id(req.params.id),colid:a.colid}).session(session);if(!edit||edit.revision!==b.revision)throw conflict();if(edit.status!=='Pending'||edit.owner===String(a._id)||!edit.levels[edit.step]?.approvers.some(p=>p.userid===String(a._id)))throw Error('This edit request is not awaiting your approval.');
  edit.history.push(event(a,b.decision,{...note,level:edit.step+1}));if(b.decision==='Rejected')edit.status='Rejected';else if(edit.step+1<edit.levels.length)edit.step++;else{
   const row=await Request.findOne({_id:edit.requestid,colid:a.colid}).session(session),line=row?.lines.id(edit.lineid);if(!line||line.attempt!==edit.lineAttempt||!logic.editAllowed(line))throw conflict();line.history.push(event(a,'Edit permitted',{...note,snapshot:{editid:String(edit._id),previousStatus:line.status,previousStage:line.stage}}));line.editPermit=String(edit._id);line.status='Edit permitted';line.stage='Edit permitted';row.revision++;await row.save({session});edit.status='Granted';
  }
  edit.revision++;await edit.save({session});result=edit;
 });await notify(a,result.status==='Pending'?result.levels[result.step].approvers.map(p=>p.email):[result.email],'Budget edit request '+result.status.toLowerCase(),result.status==='Pending'?logic.paths.editReview:logic.paths.edit);res.json({message:'Edit review recorded.',row:result});
}));
router.post('/resubmit',wrap(['edit','request'],async(req,res,a)=>{
 const b=req.body,note=logic.comment(b,true),amount=logic.amount(b.amount);let result;
 await transaction(async session=>{
  const row=await Request.findOne({_id:id(b.requestid),colid:a.colid,owner:String(a._id)}).session(session);if(!row||row.revision!==b.revision)throw conflict();const line=row.lines.id(id(b.lineid));if(!line?.editPermit||line.status!=='Edit permitted')throw Error('An approved edit permission is required.');
  const permit=await Edit.findOne({_id:line.editPermit,colid:a.colid,owner:String(a._id),requestid:String(row._id),lineid:String(line._id),status:'Granted',lineAttempt:line.attempt}).session(session);if(!permit)throw Error('This edit permission is missing or already consumed.');await activeBudget(a,row.budgetid,session);
  line.institutionLevels=await route(a,'Institution',row.institutionid,a._id,session);line.universityLevels=await route(a,'University','',a._id,session);line.amount=amount;line.comment=note.comment;line.files=note.files;line.attempt++;line.status='Pending';line.stage='Institution';line.step=0;line.editPermit='';line.history.push(event(a,'Resubmitted',{...note,attempt:line.attempt,snapshot:{amount,previousApproved:line.approvedAmount,editid:String(permit._id)}}));permit.status='Consumed';permit.revision++;await permit.save({session});row.revision++;await row.save({session});result=row;
 });await notify(a,currentEmails(result.lines.id(b.lineid)),'Revised budget awaiting institution approval',logic.paths.institution);res.json({message:'Revision submitted and locked. The previous approved amount remains in analysis until this revision is approved.'});
}));
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:20*1024*1024,files:1}}).single('file');
router.post('/upload',wrap(['request','institution','university','bulk','edit','editReview'],async(req,res,a)=>{
 await new Promise((resolve,reject)=>upload(req,res,e=>e?reject(e):resolve()));const f=req.file,types={'application/pdf':'.pdf','image/png':'.png','image/jpeg':'.jpg','application/msword':'.doc','application/vnd.openxmlformats-officedocument.wordprocessingml.document':'.docx'};if(!f||!types[f.mimetype])throw Error('Upload PDF, Word, PNG or JPG up to 20 MB.');
 const config=await require('../Models/awsconfig').findOne({colid:a.colid,type:/^aws$/i,default:/^yes$/i}).lean();if(!config?.bucket||!config.region||!config.username||!config.password)throw Error('Configure default AWS storage for this institution.');
 const key=`${a.colid}/budget2/${crypto.randomUUID()}${types[f.mimetype]}`;await new(require('aws-sdk').S3)({region:config.region,accessKeyId:config.username,secretAccessKey:config.password}).putObject({Bucket:config.bucket,Key:key,Body:f.buffer,ContentType:f.mimetype}).promise();res.json({name:f.originalname,url:`https://${config.bucket}.s3.${config.region}.amazonaws.com/${key}`});
}));
router.get('/header',wrap(views,async(req,res,a)=>res.json(await require('../Models/insdetails').findOne({colid:a.colid}).select('institutionname address logolink').lean()||{})));
module.exports=router;

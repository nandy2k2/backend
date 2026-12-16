const router=require('express').Router(),multer=require('multer'),AWS=require('aws-sdk'),crypto=require('crypto'),path=require('path');
const Documents=require('../Models/neplmsavatardocumentds'),Profiles=require('../Models/neplmsavatarprofileds'),Messages=require('../Models/neplmsavatarconversationds'),Aws=require('../Models/awsconfig'),Ollama=require('../Models/ollamaconfigurationds');
const {retrieve,groundedResult}=require('../services/nepAvatarText'),{extractIsolated}=require('../services/nepAvatarExtraction'),ai=require('../services/nepAvatarAi');
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:25*1024*1024,files:1,fields:3}}).single('file');
const route='/neplms-document-avatar';
router.use(require('../services/nepAvatarAccess')(route));
const handle=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){res.status(400).json({message:e.message});}};
const id=value=>/^[a-f\d]{24}$/i.test(String(value||''));
async function config(colid,configid) {
 if(!id(configid))throw Error('Select an AWS configuration.');
 const row=await Aws.findOne({_id:configid,colid,type:/^aws$/i}).lean();
 if(!row?.username||!row.password||!row.bucket||!row.region)throw Error('AWS configuration is incomplete.');
 return row;
}
const s3=row=>new AWS.S3({accessKeyId:row.username,secretAccessKey:row.password,region:row.region});
async function signed(colid,entry,expires=900) { const row=await config(colid,entry.configid);return s3(row).getSignedUrlPromise('getObject',{Bucket:row.bucket,Key:entry.key,Expires:expires}); }
router.get('/options',handle(async(req,res)=>{
 const [configs,ollama,profile,documents]=await Promise.all([
  Aws.find({colid:req.actor.colid,type:/^aws$/i}).select('_id name').sort({default:-1,name:1}).lean(),
  Ollama.find({colid:req.actor.colid,active:/^yes$/i}).select('_id name modelname').lean(),
  Profiles.findOne(req.scope).lean(),Documents.find(req.scope).select('_id name size createdAt').sort({createdAt:-1}).lean()
 ]);
 let photo=req.photo,photoWarning='';if(profile)try{photo=await signed(req.actor.colid,profile);}catch{photoWarning='Your uploaded avatar photo could not be loaded. Check its AWS configuration.';}
 const settings=await require('../Models/heygensettingsds').findOne({colid:req.actor.colid}).select('active voiceid voicename').lean();
 res.json({configs,ollama,photo,photoWarning,documents,providerModels:ai.providerModels,heygen:{available:settings?.active==='Yes'&&!!settings?.voiceid,voicename:settings?.voicename||settings?.voiceid||''}});
}));
router.post('/upload',(req,res,next)=>upload(req,res,e=>e?res.status(400).json({message:e.code==='LIMIT_FILE_SIZE'?'File exceeds the 25 MB limit.':e.message}):next()),handle(async(req,res)=>{
 if(!req.file)throw Error('Select a file.');const photo=req.body.kind==='photo';
 const extension=path.extname(req.file.originalname).toLowerCase();let sections,mime;
 if(photo) {
  const b=req.file.buffer;const valid=b.subarray(0,3).toString('hex')==='ffd8ff'||b.subarray(0,8).toString('hex')==='89504e470d0a1a0a'||(b.subarray(0,4).toString()==='RIFF'&&b.subarray(8,12).toString()==='WEBP');
  if(!valid||req.file.size>5*1024*1024)throw Error('Select a JPG, PNG or WebP photo up to 5 MB.');
  mime=b.subarray(0,3).toString('hex')==='ffd8ff'?'image/jpeg':b.subarray(0,4).toString()==='RIFF'?'image/webp':'image/png';
 } else { sections=await extractIsolated(req.file.buffer,extension);mime={'.pdf':'application/pdf','.ppt':'application/vnd.ms-powerpoint','.pptx':'application/vnd.openxmlformats-officedocument.presentationml.presentation'}[extension]; }
 const hash=crypto.createHash('sha256').update(req.file.buffer).digest('hex');
 if(!photo){const existing=await Documents.findOne({...req.scope,hash}).select('_id name size createdAt').lean();if(existing)return res.json({document:existing,existing:true});}
 const row=await config(req.actor.colid,req.body.configid),name=path.basename(req.file.originalname).replace(/[^\w. -]/g,'_');
 const key=`${req.actor.colid}/nep-avatar/${req.scope.owner}/${crypto.randomUUID()}-${name}`;
 const client=s3(row);await client.putObject({Bucket:row.bucket,Key:key,Body:req.file.buffer,ContentType:mime,ServerSideEncryption:'AES256'}).promise();
 try{
  if(photo){await Profiles.findOneAndUpdate(req.scope,{$set:{...req.scope,configid:String(row._id),key}},{upsert:true,new:true});return res.json({photo:await signed(req.actor.colid,{configid:row._id,key})});}
  const document=await Documents.create({...req.scope,name,hash,configid:String(row._id),key,size:req.file.size,sections});
  res.json({document:{_id:document._id,name,size:document.size,createdAt:document.createdAt},sections:sections.length});
 }catch(e){await client.deleteObject({Bucket:row.bucket,Key:key}).promise().catch(()=>{});throw e;}
}));
async function document(req) {
 if(!id(req.params.id))throw Error('Select a document.');
 const row=await Documents.findOne({...req.scope,_id:req.params.id}).lean();if(!row)throw Error('Document not found.');return row;
}
router.get('/documents/:id/file',handle(async(req,res)=>res.json({url:await signed(req.actor.colid,await document(req))})));
router.get('/documents/:id/messages',handle(async(req,res)=>{await document(req);const messages=await Messages.find({...req.scope,documentid:req.params.id}).sort({createdAt:-1}).limit(50).lean();res.json({messages:messages.reverse()});}));
const HeygenJobs=require('../Models/nepheygenvideods'),heygen=require('../services/heygen');
async function message(req){if(!id(req.params.messageid))throw Error('Select an answer.');const row=await Messages.findOne({...req.scope,_id:req.params.messageid}).lean();if(!row)throw Error('Answer not found.');return row;}
router.post('/messages/:messageid/video',handle(async(req,res)=>{
 const answer=await message(req),filter={...req.scope,messageid:String(answer._id)};
 let job=await HeygenJobs.findOne(filter).lean();
 if(job&&['Processing','Completed'].includes(job.status))return res.json({video:heygen.publicJob(job)});
 if(req.body.consent!==true)throw Error('Confirm permission to animate your photo and send the photo and answer to HeyGen.');
 if(answer.answer.length>2500)throw Error('This answer is too long for a talking-photo clip. Ask a more specific question for a shorter answer.');
 const config=await heygen.configuration(req.actor.colid);if(!config.voiceid)throw Error('Select a default HeyGen voice in Settings.');
 if(!job){
  const profile=await Profiles.findOne(req.scope).lean();const photo=profile?await signed(req.actor.colid,profile,86400):req.photo;
  if(!heygen.https(photo))throw Error('Upload a photo through AWS or provide a reachable HTTPS profile photo before generating a talking photo.');
  job=await HeygenJobs.findOneAndUpdate(filter,{$setOnInsert:{...filter,requestkey:crypto.randomUUID(),script:answer.answer,photo,voiceid:config.voiceid,model:config.model,consentat:new Date(),status:'Ready'}},{upsert:true,new:true}).lean();
 }
 if(Date.now()-new Date(job.createdAt).getTime()>23*3600000&&job.status!=='Completed')throw Error('This incomplete request is outside the safe retry window. Review it in the HeyGen dashboard before creating a new answer.');
 if(job.videoid&&job.status==='Failed')throw Error('HeyGen reported this render failed. Review the existing video in HeyGen; automatic regeneration is disabled to avoid duplicate charges.');
 const claimed=await HeygenJobs.findOneAndUpdate({_id:job._id,...req.scope,$or:[{status:{$in:['Ready','Failed']}},{status:'Preparing',startedAt:{$lt:new Date(Date.now()-240000)}}]},{$set:{status:'Preparing',startedAt:new Date(),error:''}},{new:true}).lean();
 if(!claimed)return res.json({video:heygen.publicJob(await HeygenJobs.findOne(filter).lean())});
 try{
  if(!claimed.audiourl){claimed.audiourl=await heygen.speech(config,claimed);await HeygenJobs.updateOne({_id:claimed._id,...req.scope},{$set:{audiourl:claimed.audiourl}});}
  const videoid=claimed.videoid||await heygen.generate(config,claimed);
  job=await HeygenJobs.findOneAndUpdate({_id:claimed._id,...req.scope},{$set:{videoid,status:'Processing',error:''}},{new:true}).lean();
 }catch(e){job=await HeygenJobs.findOneAndUpdate({_id:claimed._id,...req.scope},{$set:{status:'Failed',error:e.message}},{new:true}).lean();}
 res.json({video:heygen.publicJob(job)});
}));
router.get('/messages/:messageid/video',handle(async(req,res)=>{
 await message(req);const filter={...req.scope,messageid:req.params.messageid};let job=await HeygenJobs.findOne(filter).lean();
 if(!job)return res.json({video:null});
 if(job.status==='Preparing'&&Date.now()-new Date(job.startedAt).getTime()>240000)return res.json({video:{...heygen.publicJob(job),status:'Failed',error:'Preparation was interrupted. Retry the same answer to resume safely.'}});
 if(job.videoid&&(job.status==='Processing'||(job.status==='Completed'&&req.query.refresh==='1'))){
  const claimed=await HeygenJobs.findOneAndUpdate({...filter,$or:[{checkedAt:{$lt:new Date(Date.now()-5000)}},{checkedAt:{$exists:false}}]},{$set:{checkedAt:new Date()}},{new:true}).lean();
  if(claimed){const state=await heygen.status(await heygen.configuration(req.actor.colid),job.videoid);job=await HeygenJobs.findOneAndUpdate(filter,{$set:state},{new:true}).lean();}
 }
 res.json({video:heygen.publicJob(job)});
}));
const pending=new Set();
router.post('/documents/:id/ask',handle(async(req,res)=>{
 const row=await document(req),question=typeof req.body.question==='string'?req.body.question.trim():'';
 if(!question||question.length>2000)throw Error('Enter a question up to 2000 characters.');
 const key=`${req.actor.colid}:${req.scope.owner}`;if(pending.has(key))return res.status(429).json({message:'Please wait for the current answer.'});pending.add(key);
 try{
  const evidence=retrieve(row.sections,question);
  const raw=await ai.answer({colid:req.actor.colid,provider:req.body.provider,model:req.body.model,ollamaConfigId:req.body.ollamaConfigId,evidence,question});
  const result=groundedResult(raw,evidence);
  const message=await Messages.create({...req.scope,documentid:String(row._id),question,...result,provider:req.body.provider,model:req.body.model});res.json({message});
 }finally{pending.delete(key);}
}));
module.exports=router;

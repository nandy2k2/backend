const router=require('express').Router(),Config=require('../Models/heygensettingsds'),heygen=require('../services/heygen');
const CustomVoice=require('../Models/heygencustomvoiceds'),crypto=require('crypto'),multer=require('multer');
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:25*1024*1024,files:1,fields:5}}).single('file');
router.use(require('../services/nepAvatarAccess')('/settings-heygen'));
const handle=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){res.status(400).json({message:e.message});}};
router.get('/',handle(async(req,res)=>res.json(heygen.publicConfig(await Config.findOne({colid:req.actor.colid}).select('+keycipher').lean()))));
router.post('/key',handle(async(req,res)=>{
 const apikey=typeof req.body.apikey==='string'?req.body.apikey.trim():'';
 if(!apikey||apikey.length>4096)throw Error('Enter a valid HeyGen API key.');
 await Config.findOneAndUpdate({colid:req.actor.colid},{$set:{keycipher:heygen.seal(apikey,req.actor.colid),updatedby:req.actor.email},$setOnInsert:{colid:req.actor.colid,active:'No'}},{upsert:true,runValidators:true});
 res.json({hasKey:true});
}));
router.post('/',handle(async(req,res)=>{
 const colid=req.actor.colid,old=await Config.findOne({colid}).select('+keycipher').lean();
 const apikey=typeof req.body.apikey==='string'?req.body.apikey.trim():'';
 if(apikey.length>4096)throw Error('API key is too long.');
 if(!['Yes','No'].includes(req.body.active))throw Error('Select Active Yes or No.');
 if(!['heygen-avatar-6','heygen-avatar-6-turbo'].includes(req.body.model))throw Error('Select a supported HeyGen model.');
 const voiceid=typeof req.body.voiceid==='string'?req.body.voiceid.trim():'';
 if(voiceid.length>200||/[\r\n]/.test(voiceid))throw Error('Invalid voice ID.');
 if(req.body.active==='Yes'&&(!voiceid||!(apikey||old?.keycipher)))throw Error('API key and default voice ID are required before activation.');
 const update={active:req.body.active,model:req.body.model,voiceid,voicename:String(req.body.voicename||'').slice(0,200),updatedby:req.actor.email};if(apikey)update.keycipher=heygen.seal(apikey,colid);
 const row=await Config.findOneAndUpdate({colid},{$set:update,$setOnInsert:{colid}},{upsert:true,new:true,runValidators:true}).select('+keycipher').lean();res.json(heygen.publicConfig(row));
}));
router.get('/voices',handle(async(req,res)=>{
 const config=await Config.findOne({colid:req.actor.colid}).select('+keycipher').lean();if(!config?.keycipher)throw Error('Save your HeyGen API key first.');
 res.json(await heygen.voices({...config,apikey:heygen.open(config.keycipher,req.actor.colid)},req.query));
}));
async function savedConfig(colid){const config=await Config.findOne({colid}).select('+keycipher').lean();if(!config?.keycipher)throw Error('Save the institution HeyGen API key first.');return {...config,apikey:heygen.open(config.keycipher,colid)};}
router.get('/custom-voices',handle(async(req,res)=>res.json({voices:(await CustomVoice.find({colid:req.actor.colid}).sort({createdAt:-1}).limit(100).lean()).map(heygen.publicVoice)})));
router.post('/custom-voices',(req,res,next)=>upload(req,res,error=>error?res.status(400).json({message:error.code==='LIMIT_FILE_SIZE'?'Select an MP3 or WAV recording up to 25 MB.':error.message}):next()),handle(async(req,res)=>{
 const {mime,...payload}=require('../services/heygenVoiceUpload').validateVoiceUpload(req.body,req.file),colid=req.actor.colid;
 const config=await savedConfig(colid),filter={colid,fingerprint:payload.fingerprint};
 let job=await CustomVoice.findOneAndUpdate(filter,{$setOnInsert:{...payload,colid,requestkey:crypto.randomUUID(),createdby:req.actor.email,consentat:new Date(),status:'Ready'}},{new:true,upsert:true}).lean();
 if(job.voiceid)return res.json({voice:heygen.publicVoice(job),existing:true});
 if(Date.now()-new Date(job.createdAt).getTime()>23*3600000)throw Error('This incomplete upload is outside the safe retry window. Review it in HeyGen before creating another clone.');
 const claim=await CustomVoice.findOneAndUpdate({...filter,$or:[{status:{$in:['Ready','Error']}},{status:'Uploading',startedAt:{$lt:new Date(Date.now()-240000)}}]},{$set:{status:'Uploading',startedAt:new Date(),error:''}},{new:true}).lean();
 if(!claim)return res.json({voice:heygen.publicVoice(job),existing:true});
 try{
  if(!claim.assetid){claim.assetid=await heygen.uploadVoice(config,claim,req.file,mime);await CustomVoice.updateOne({...filter,_id:claim._id},{$set:{assetid:claim.assetid}});}
  const voiceid=await heygen.createVoice(config,claim);
  job=await CustomVoice.findOneAndUpdate({...filter,_id:claim._id},{$set:{voiceid,status:'PENDING',error:''}},{new:true}).lean();
 }catch(error){job=await CustomVoice.findOneAndUpdate({...filter,_id:claim._id},{$set:{status:'Error',error:error.message}},{new:true}).lean();}
 res.json({voice:heygen.publicVoice(job)});
}));
router.get('/custom-voices/:id',handle(async(req,res)=>{
 if(!/^[a-f\d]{24}$/i.test(req.params.id))throw Error('Select a custom voice.');
 const filter={_id:req.params.id,colid:req.actor.colid};let job=await CustomVoice.findOne(filter).lean();if(!job)return res.status(404).json({message:'Custom voice not found.'});
 if(job.status==='Uploading'&&Date.now()-new Date(job.startedAt).getTime()>240000)return res.json({voice:{...heygen.publicVoice(job),status:'Error',error:'The upload was interrupted. Upload the same file with the same settings to resume safely.'}});
 if(job.voiceid){
  const claim=await CustomVoice.findOneAndUpdate({...filter,$or:[{checkedAt:{$lt:new Date(Date.now()-5000)}},{checkedAt:{$exists:false}}]},{$set:{checkedAt:new Date()}},{new:true}).lean();
  if(claim){const result=await heygen.voiceStatus(await savedConfig(req.actor.colid),job.voiceid);job=await CustomVoice.findOneAndUpdate(filter,{$set:result},{new:true}).lean();}
 }
 res.json({voice:heygen.publicVoice(job)});
}));
module.exports=router;

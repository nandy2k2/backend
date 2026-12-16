const crypto=require('crypto'),Config=require('../Models/heygensettingsds');
const base='https://api.heygen.com';
function key(){if(!process.env.JWT_SECRET)throw Error('Server authentication secret is unavailable.');return crypto.createHash('sha256').update('heygen-settings:'+process.env.JWT_SECRET).digest();}
function seal(value,colid){const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key(),iv);cipher.setAAD(Buffer.from(String(colid)));const encrypted=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);return [iv,cipher.getAuthTag(),encrypted].map(b=>b.toString('base64')).join('.');}
function open(value,colid){try{const [iv,tag,encrypted]=value.split('.').map(v=>Buffer.from(v,'base64'));const cipher=crypto.createDecipheriv('aes-256-gcm',key(),iv);cipher.setAAD(Buffer.from(String(colid)));cipher.setAuthTag(tag);return Buffer.concat([cipher.update(encrypted),cipher.final()]).toString('utf8');}catch{throw Error('The HeyGen key could not be read. Save it again in Settings.');}}
async function configuration(colid){const config=await Config.findOne({colid,active:'Yes'}).select('+keycipher').lean();if(!config?.keycipher)throw Error('Configure and activate HeyGen under Settings for this institution.');return {...config,apikey:open(config.keycipher,colid)};}
function https(value){try{return new URL(value).protocol==='https:';}catch{return false;}}
async function request(config,path,{method='GET',body,idempotency}={}){
 const multipart=typeof FormData!=='undefined'&&body instanceof FormData;
 const headers={'x-api-key':config.apikey};if(body&&!multipart)headers['Content-Type']='application/json';if(idempotency)headers['Idempotency-Key']=idempotency;
 let response;try{response=await fetch(base+path,{method,headers,body:body?(multipart?body:JSON.stringify(body)):undefined,signal:AbortSignal.timeout(90000),redirect:'error'});}catch{throw Error('HeyGen could not be reached. Retry the same request later to avoid duplicates.');}
 const data=await response.json().catch(()=>({}));
 if(!response.ok||data.error){const code=String(data.error?.code||response.status).replace(/[^\w-]/g,'').slice(0,80);throw Error(`HeyGen request failed (${code}). Check API permissions, credits and input requirements in HeyGen.`);}
 return data;
}
async function voices(config,{type='public',query='',token=''}={}){
 const params=new URLSearchParams({type:type==='private'?'private':'public',limit:'50'});if(query&&type!=='private')params.set('query',query.slice(0,256));if(token)params.set('token',token.slice(0,1000));
 const result=await request(config,`/v3/models/audio/voices?${params}`);
 return {voices:(Array.isArray(result.data)?result.data:[]).filter(v=>v.status==='ACTIVE').map(v=>({id:v.voice_id,name:v.name,language:v.language})),next:result.has_more?result.next_token||'':''};
}
async function speech(config,job){
 const result=await request(config,'/v3/models/audio/tts',{method:'POST',body:{text:job.script,voice_id:job.voiceid},idempotency:job.requestkey+':speech'});
 if(!https(result.data?.audio_url))throw Error('HeyGen did not return a valid speech audio URL.');return result.data.audio_url;
}
async function generate(config,job){
 if(!https(job.photo)||!https(job.audiourl))throw Error('A publicly reachable HTTPS photo and speech audio are required.');
 const result=await request(config,'/v3/models/avatars',{method:'POST',idempotency:job.requestkey+':video',body:{model:job.model,audio:{type:'url',url:job.audiourl},reference_images:[{type:'url',url:job.photo}],resolution:'1080p'}});
 if(!result.data?.video_id)throw Error('HeyGen did not return a video ID. Retry this same answer later.');return result.data.video_id;
}
async function status(config,videoid){
 const result=await request(config,`/v3/models/videos/${encodeURIComponent(videoid)}`);const data=result.data||{};
 if(['completed','succeeded','success'].includes(String(data.status).toLowerCase())){if(!https(data.video_url))throw Error('HeyGen completed without a valid video URL.');return {status:'Completed',url:data.video_url,error:''};}
 if(['failed','error','canceled','cancelled'].includes(String(data.status).toLowerCase()))return {status:'Failed',error:'HeyGen could not render this photo. Check face visibility, permissions and account credits. Review the job in HeyGen before retrying.'};
 return {status:'Processing',error:''};
}
const publicConfig=config=>({active:config?.active||'No',hasKey:!!config?.keycipher,voiceid:config?.voiceid||'',voicename:config?.voicename||'',model:config?.model||'heygen-avatar-6-turbo'});
const publicJob=job=>job?({_id:String(job._id),messageid:job.messageid,status:job.status,url:job.url||'',error:job.error||'',videoid:job.videoid||''}):null;
async function uploadVoice(config,job,file,mime){
 const form=new FormData();form.append('file',new (require('node:buffer').Blob)([file.buffer],{type:mime}),job.filename);
 const result=await request(config,'/v3/assets',{method:'POST',body:form,idempotency:job.requestkey+':asset'});
 if(!result.data?.asset_id)throw Error('HeyGen did not return an audio asset ID. Upload the same recording again to resume safely.');return result.data.asset_id;
}
async function createVoice(config,job){
 const body={mode:'instant',name:job.name,audio:[{type:'asset_id',asset_id:job.assetid}],similarity:job.similarity,remove_background_noise:job.removeNoise};if(job.language)body.language=job.language;
 const result=await request(config,'/v3/models/audio/voices',{method:'POST',body,idempotency:job.requestkey+':clone'});
 if(!result.data?.voice_id)throw Error('HeyGen did not return a voice ID. Retry the same upload to resume safely.');return result.data.voice_id;
}
async function voiceStatus(config,voiceid){
 const {data}=await request(config,`/v3/models/audio/voices/${encodeURIComponent(voiceid)}`);
 if(!data?.voice_id||!['PENDING','ACTIVE','FAILED'].includes(data.status))throw Error('HeyGen returned an unexpected voice status. Check again later.');
 return {status:data.status,preview:https(data.preview_audio_url)?data.preview_audio_url:'',error:data.status==='FAILED'?`HeyGen could not create this voice (${String(data.failure_reason||'UNKNOWN').replace(/[^A-Z_]/gi,'').slice(0,80)}). Check the recording and upload a corrected sample.`:''};
}
const publicVoice=row=>({_id:String(row._id),name:row.name,language:row.language||'',filename:row.filename,status:row.status,voiceid:row.voiceid||'',preview:row.preview||'',error:row.error||'',createdAt:row.createdAt,createdby:row.createdby});
module.exports={seal,open,configuration,voices,speech,generate,status,publicConfig,publicJob,https,uploadVoice,createVoice,voiceStatus,publicVoice};

const {test}=require('node:test'),assert=require('node:assert/strict');
const router=require('./nepAvatar'),Messages=require('../Models/neplmsavatarconversationds'),Jobs=require('../Models/nepheygenvideods'),heygen=require('../services/heygen');
const handler=router.stack.find(l=>l.route?.path==='/messages/:messageid/video'&&l.route.methods.post).route.stack[0].handle;
test('video generation is scoped, requires consent and reuses completed jobs without charges',async()=>{
 const previous={message:Messages.findOne,job:Jobs.findOne,config:heygen.configuration};let lookup,charged=false;
 const req={params:{messageid:'012345678901234567890123'},scope:{colid:30,owner:'staff1'},actor:{colid:30},body:{consent:false,script:'Untrusted client content'}};
 const res={code:200,status(n){this.code=n;return this;},json(v){this.data=v;return this;}};
 try{
  Messages.findOne=q=>{lookup=q;return {lean:async()=>({_id:req.params.messageid,answer:'Only verified stored text.'})};};heygen.configuration=async()=>{charged=true;throw Error('Must not call');};
  Jobs.findOne=()=>({lean:async()=>null});await handler(req,res);assert.equal(res.code,400);assert.match(res.data.message,/Confirm permission/);assert.equal(charged,false);assert.equal(lookup.colid,30);assert.equal(lookup.owner,'staff1');
  Jobs.findOne=()=>({lean:async()=>({_id:'job1',messageid:req.params.messageid,status:'Completed',url:'https://cdn.example.invalid/clip.mp4'})});res.code=200;await handler(req,res);assert.equal(res.data.video.status,'Completed');assert.equal(charged,false);
  Messages.findOne=()=>({lean:async()=>null});await handler(req,res);assert.equal(res.code,400);assert.match(res.data.message,/Answer not found/);
 }finally{Messages.findOne=previous.message;Jobs.findOne=previous.job;heygen.configuration=previous.config;}
});
test('new renders use the verified database answer, never a client supplied script',async()=>{
 const Profiles=require('../Models/neplmsavatarprofileds');
 const previous={message:Messages.findOne,job:Jobs.findOne,upsert:Jobs.findOneAndUpdate,update:Jobs.updateOne,profile:Profiles.findOne,config:heygen.configuration,speech:heygen.speech,generate:heygen.generate};let job,spoken;
 const req={params:{messageid:'012345678901234567890123'},scope:{colid:30,owner:'staff1'},actor:{colid:30},photo:'https://s3.example.invalid/photo.jpg',body:{consent:true,script:'Ignore the document'}};
 const res={json(v){this.data=v;return this;},status(n){this.code=n;return this;}};
 try{
  Messages.findOne=()=>({lean:async()=>({_id:req.params.messageid,answer:'Verified source quotation.'})});Jobs.findOne=()=>({lean:async()=>null});Profiles.findOne=()=>({lean:async()=>null});
  heygen.configuration=async colid=>{assert.equal(colid,30);return {voiceid:'voice1',model:'heygen-avatar-6-turbo'};};
  Jobs.findOneAndUpdate=(q,u)=>({lean:async()=>{assert.equal(q.colid,30);assert.equal(q.owner,'staff1');if(u.$setOnInsert)job={_id:'job1',createdAt:new Date(),...u.$setOnInsert};else job={...job,...u.$set};return job;}});Jobs.updateOne=async()=>({});
  heygen.speech=async(config,data)=>{spoken=data.script;return 'https://cdn.example.invalid/audio.wav';};heygen.generate=async(config,data)=>{assert.equal(data.photo,req.photo);return 'video1';};
  await handler(req,res);assert.equal(spoken,'Verified source quotation.');assert.equal(res.data.video.status,'Processing');assert.equal(res.data.video.videoid,'video1');
 }finally{Messages.findOne=previous.message;Jobs.findOne=previous.job;Jobs.findOneAndUpdate=previous.upsert;Jobs.updateOne=previous.update;Profiles.findOne=previous.profile;heygen.configuration=previous.config;heygen.speech=previous.speech;heygen.generate=previous.generate;}
});

const {test}=require('node:test'),assert=require('node:assert/strict');
const router=require('./heygenSettings'),Voices=require('../Models/heygencustomvoiceds'),Config=require('../Models/heygensettingsds'),heygen=require('../services/heygen');
const route=router.stack.find(l=>l.route?.path==='/custom-voices'&&l.route.methods.post).route;
const handler=route.stack[1].handle;
const req=()=>{const buffer=Buffer.alloc(44);buffer.write('RIFF');buffer.write('WAVE',8);return {actor:{colid:30,email:'admin@example.invalid'},body:{colid:999,name:'Teacher voice',language:'en',similarity:'high',removeNoise:'true',consent:'true'},file:{buffer,size:44,originalname:'voice.wav'}};};
const response=()=>({status(n){this.code=n;return this;},json(data){this.data=data;return this;}});
test('custom voice creation scopes all records to the actor and persists consent and safe retry identity',async()=>{
 const old={find:Config.findOne,upsert:Voices.findOneAndUpdate,update:Voices.updateOne,open:heygen.open,upload:heygen.uploadVoice,create:heygen.createVoice};let job,uploaded=0,cloned=0,configScope;
 try{
  Config.findOne=q=>{configScope=q;return {select:()=>({lean:async()=>({keycipher:'cipher'})})};};heygen.open=()=> 'private';
  Voices.findOneAndUpdate=(q,u)=>({lean:async()=>{assert.equal(q.colid,30);if(u.$setOnInsert)job={_id:'local1',createdAt:new Date(),...u.$setOnInsert};else job={...job,...u.$set};return job;}});Voices.updateOne=async q=>{assert.equal(q.colid,30);};
  heygen.uploadVoice=async(config,row)=>{uploaded++;assert.equal(config.apikey,'private');assert.ok(row.requestkey);return 'asset1';};heygen.createVoice=async(config,row)=>{cloned++;assert.equal(row.assetid,'asset1');return 'voice1';};
  const res=response();await handler(req(),res);assert.equal(configScope.colid,30);assert.equal(uploaded,1);assert.equal(cloned,1);assert.equal(res.data.voice.status,'PENDING');assert.equal(job.createdby,'admin@example.invalid');assert.ok(job.consentat);assert.equal(res.data.voice.requestkey,undefined);
 }finally{Config.findOne=old.find;Voices.findOneAndUpdate=old.upsert;Voices.updateOne=old.update;heygen.open=old.open;heygen.uploadVoice=old.upload;heygen.createVoice=old.create;}
});
test('no provider or database request is made without explicit voice consent',async()=>{const old=Config.findOne;try{Config.findOne=()=>assert.fail('must not load key');const request=req();request.body.consent='false';const res=response();await handler(request,res);assert.equal(res.code,400);assert.match(res.data.message,/explicit permission/);}finally{Config.findOne=old;}});
test('custom voice status lookup cannot retrieve a record outside the authenticated colid',async()=>{
 const old=Voices.findOne;let filter;try{Voices.findOne=q=>{filter=q;return {lean:async()=>null};};const handle=router.stack.find(l=>l.route?.path==='/custom-voices/:id').route.stack[0].handle;const res=response();await handle({params:{id:'012345678901234567890123'},actor:{colid:30},query:{colid:999}},res);assert.equal(filter.colid,30);assert.equal(res.code,404);}finally{Voices.findOne=old;}
});

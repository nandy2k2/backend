const {test}=require('node:test'),assert=require('node:assert/strict'),heygen=require('./heygen');
test('tenant-bound encryption and public configuration never disclose saved secrets',()=>{
 const previous=process.env.JWT_SECRET;process.env.JWT_SECRET='test-secret';try{const sealed=heygen.seal('private-key',30);assert.notEqual(sealed,'private-key');assert.equal(heygen.open(sealed,30),'private-key');assert.throws(()=>heygen.open(sealed,31),/could not be read/);assert.equal(JSON.stringify(heygen.publicConfig({keycipher:sealed,active:'Yes'})).includes('private-key'),false);}finally{if(previous===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=previous;}
});
test('current HeyGen API uses the saved answer, photo, voice and stable retry keys',async()=>{
 const previous=global.fetch,calls=[];global.fetch=async(url,options)=>{calls.push({url,options,body:options.body?JSON.parse(options.body):null});return {ok:true,json:async()=>({data:url.includes('/audio/tts')?{audio_url:'https://cdn.example.invalid/audio.wav'}:{video_id:'video-1'}})};};
 try{const config={apikey:'secret'},job={script:'Verified document answer.',voiceid:'voice-1',model:'heygen-avatar-6-turbo',requestkey:'stable-key',photo:'https://s3.example.invalid/portrait.jpg'};
  job.audiourl=await heygen.speech(config,job);assert.equal(await heygen.generate(config,job),'video-1');assert.equal(calls[0].body.text,job.script);assert.equal(calls[0].body.voice_id,'voice-1');assert.equal(calls[0].options.headers['x-api-key'],'secret');assert.equal(calls[1].body.reference_images[0].url,job.photo);assert.equal(calls[1].body.resolution,'1080p');assert.equal(calls[1].options.headers['Idempotency-Key'],'stable-key:video');assert.equal(calls[1].url,'https://api.heygen.com/v3/models/avatars');
  await heygen.generate(config,job);assert.equal(calls[2].options.headers['Idempotency-Key'],calls[1].options.headers['Idempotency-Key']);
 }finally{global.fetch=previous;}
});
test('status, invalid keys and failed renders are safely reported',async()=>{
 const previous=global.fetch;try{
  global.fetch=async()=>({ok:true,json:async()=>({data:{status:'completed',video_url:'https://cdn.example.invalid/clip.mp4'}})});assert.equal((await heygen.status({apikey:'secret'},'id')).status,'Completed');
  global.fetch=async()=>({ok:true,json:async()=>({data:{status:'failed'}})});assert.equal((await heygen.status({apikey:'secret'},'id')).status,'Failed');
  global.fetch=async()=>({ok:false,status:401,json:async()=>({error:{code:'unauthorized',message:'secret'}})});await assert.rejects(heygen.status({apikey:'secret'},'id'),e=>e.message.includes('unauthorized')&&!e.message.includes('secret'));
 }finally{global.fetch=previous;}
});

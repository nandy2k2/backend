const {test}=require('node:test'),assert=require('node:assert/strict');
const {validateVoiceUpload}=require('./heygenVoiceUpload'),heygen=require('./heygen');
const body={name:'My teaching voice',language:'en',similarity:'extra_high',removeNoise:'true',consent:'true'};
const wav=()=>{const buffer=Buffer.alloc(44);buffer.write('RIFF',0);buffer.write('WAVE',8);return {buffer,size:44,originalname:'recording.wav'};};
test('voice consent, audio format and stable upload identity are validated before provider calls',()=>{
 const first=validateVoiceUpload(body,wav());assert.equal(first.mime,'audio/wav');assert.equal(first.removeNoise,true);assert.equal(first.fingerprint,validateVoiceUpload(body,wav()).fingerprint);assert.notEqual(first.fingerprint,validateVoiceUpload({...body,name:'A different voice'},wav()).fingerprint);
 assert.throws(()=>validateVoiceUpload({...body,consent:'false'},wav()),/explicit permission/);assert.throws(()=>validateVoiceUpload(body,{...wav(),originalname:'recording.png'}),/not a supported/);assert.throws(()=>validateVoiceUpload({...body,name:''},wav()),/voice name/);assert.throws(()=>validateVoiceUpload(body,{...wav(),size:30*1024*1024}),/25 MB/);
 assert.equal(validateVoiceUpload({...body,language:''},{buffer:Buffer.from('ID3test'),size:7,originalname:'voice.mp3'}).mime,'audio/mpeg');
});
test('audio asset upload, instant cloning and status use documented requests and stable retry keys',async()=>{
 const previous=global.fetch,calls=[];global.fetch=async(url,options)=>{calls.push({url,options});return {ok:true,json:async()=>({data:url.endsWith('/assets')?{asset_id:'asset1'}:options.method==='POST'?{voice_id:'voice1'}:{voice_id:'voice1',status:'ACTIVE',preview_audio_url:'https://cdn.example.invalid/preview.wav'}})};};
 try{
  const config={apikey:'secret'},job={...validateVoiceUpload(body,wav()),requestkey:'stable-upload'};
  job.assetid=await heygen.uploadVoice(config,job,wav(),'audio/wav');assert.equal(job.assetid,'asset1');assert.equal(calls[0].options.headers['Content-Type'],undefined);assert.equal(calls[0].options.body.get('file').type,'audio/wav');
  assert.equal(await heygen.createVoice(config,job),'voice1');const sent=JSON.parse(calls[1].options.body);assert.equal(sent.mode,'instant');assert.deepEqual(sent.audio,[{type:'asset_id',asset_id:'asset1'}]);assert.equal(sent.name,body.name);assert.equal(calls[1].options.headers['Idempotency-Key'],'stable-upload:clone');
  assert.equal((await heygen.voiceStatus(config,'voice1')).status,'ACTIVE');
 }finally{global.fetch=previous;}
});

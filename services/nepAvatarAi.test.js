const {test}=require('node:test'),assert=require('node:assert/strict');
const Config=require('../Models/aiconfigurationds'),Ollama=require('../Models/ollamaconfigurationds'),{answer}=require('./nepAvatarAi');
test('all four providers use selected models and institution-scoped credentials',async()=>{
 const original={find:Config.findOne,ollama:Ollama.findOne,fetch:global.fetch};let scope,ollamaScope,call;
 try{
  Config.findOne=q=>{scope=q;return {sort:()=>({lean:async()=>({apikey:'test-key'})})};};Ollama.findOne=q=>{ollamaScope=q;return {lean:async()=>({serveraddress:'http://localhost:11434'})};};
  global.fetch=async(url,options)=>{call={url,headers:options.headers,body:JSON.parse(options.body)};return {ok:true,json:async()=>({choices:[{message:{content:'openai'}}],candidates:[{content:{parts:[{text:'gemini'}]}}],content:[{type:'text',text:'claude'}],response:'ollama'})};};
  for(const [provider,expected] of [['Gemini','gemini'],['Claude','claude'],['OpenAI','openai'],['Ollama','ollama']]){
   assert.equal(await answer({colid:30,provider,model:'selected-model',ollamaConfigId:'id',question:'Question',evidence:[{id:1,text:'Course evidence'}]}),expected);
   if(provider==='Ollama'){assert.equal(ollamaScope.colid,30);assert.equal(call.body.model,'selected-model');}
   else{assert.equal(scope.colid,30);assert.match(String(scope.active),/yes/i);if(provider==='Gemini')assert.match(call.url,/selected-model/);else assert.equal(call.body.model,'selected-model');}
  }
  await assert.rejects(answer({colid:30,provider:'Unknown',model:'m'}),/Select a provider/);
 }finally{Config.findOne=original.find;Ollama.findOne=original.ollama;global.fetch=original.fetch;}
});
test('extraction worker returns isolated parsed content',async()=>{
 const zip=new (require('jszip'))();zip.file('ppt/slides/slide1.xml','<slide xmlns:a="a"><a:t>Text evidence</a:t></slide>');
 const sections=await require('./nepAvatarExtraction').extractIsolated(await zip.generateAsync({type:'nodebuffer'}),'.pptx');assert.equal(sections[0].text,'Text evidence');
});

const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const helpers=require('../utils/remedialGeneration');
function fixture({defaultMissing=false,modelFailure=false,empty=false}={}){
 const calls=[],uploads=[],saved=[],queries=[];
 const chain=value=>({sort(){return this;},lean:async()=>value});
 const deps={path:require('node:path'),'aws-sdk':{S3:function(){this.putObject=options=>({promise:async()=>uploads.push(options)});}},'../Models/neplmsdescriptiveassessmentds':{},'../Models/neplmsdescriptiveattemptds':{},'../Models/aiconfigurationds':{findOne:query=>{queries.push(query);return chain(defaultMissing&&query.default?null:{apikey:'secret'});}},'../Models/awsconfig':{findOne:query=>{queries.push(query);return chain({username:'aws-user',password:'aws-secret',bucket:'test-bucket',region:'ap-south-1'});}},'../Models/neplmsremedialds':{create:async row=>{saved.push(row);return row;}},'../utils/remedialGeneration':helpers,jsonwebtoken:{verify:token=>{if(token!=='good')throw Error();return {colid:42,user:'staff@test'};}},'../Models/user':{exists:async query=>{queries.push(query);return true;}}};
 const module={exports:{}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/neplmsremedialctlrds'),'utf8'),{module,exports:module.exports,require:name=>deps[name],URL,AbortSignal,Buffer,Date,process:{env:{JWT_SECRET:'secret'}},fetch:async(url,options={})=>{
  calls.push({url:String(url),options});
  if(!String(url).includes(':generateContent'))return {ok:true,json:async()=>({models:[{name:'models/gemini-test',supportedGenerationMethods:['generateContent']},{name:'models/embedding-test',supportedGenerationMethods:['embedContent']}]})};
  if(modelFailure)return {ok:false,json:async()=>({error:{message:'Selected model unavailable'}})};
  const body=JSON.parse(options.body),concept=body.generationConfig.responseMimeType==='application/json';
  return {ok:true,json:async()=>({candidates:[{content:{parts:[{text:concept?'{"concept":"Fractions","reason":"Needs visual explanation"}':empty?'':'<h1>Fractions</h1><svg viewBox="0 0 100 100"><title>Parts of a whole</title><rect width="50" height="80" fill="teal"/></svg>'}]}}]})};
 }});
 const response=()=>({code:200,status(code){this.code=code;return this;},json(body){this.body=body;}});
 return {calls,uploads,saved,queries,async material(body={}){const res=response();await module.exports.generateMaterial({body:{colid:42,user:'staff@test',provider:'Gemini',model:'gemini-test',additionalprompt:'Use colourful pie diagrams',graphics:true,items:[{regno:'R1',course:'Maths',coursecode:'M1',question:'Add fractions',marks:1,maxmarks:5}],...body}},res);return res;},async models(token='good'){const res=response();await module.exports.getGeminiModels({query:{colid:99},get:()=>`Bearer ${token}`},res);return res;}};
}
test('graphics mode sends selected model to both concept and material generation, saves metadata and uploads self-contained visuals',async()=>{
 const f=fixture({defaultMissing:true}),res=await f.material();assert.equal(res.code,200);assert.equal(f.calls.length,2);assert.ok(f.calls.every(call=>call.url.includes('/gemini-test:generateContent')));assert.ok(f.queries.every(query=>query.colid===42));
 const prompt=JSON.parse(f.calls[1].options.body).contents[0].parts[0].text;assert.match(prompt,/at least three/);assert.match(prompt,/Use colourful pie diagrams/);assert.match(prompt,/inline SVG/);
 assert.equal(f.saved[0].graphics,true);assert.equal(f.saved[0].model,'gemini-test');assert.equal(f.saved[0].additionalprompt,'Use colourful pie diagrams');assert.match(f.saved[0].title,/Graphics-rich/);assert.match(f.uploads[0].Body.toString(),/<svg/);assert.match(f.uploads[0].Body.toString(),/script-src 'none'/);
});
test('standard material stays standard and selected-model failures never silently switch models or upload content',async()=>{
 const normal=fixture();assert.equal((await normal.material({graphics:false,additionalprompt:''})).code,200);assert.equal(normal.saved[0].graphics,false);assert.doesNotMatch(JSON.parse(normal.calls[1].options.body).contents[0].parts[0].text,/at least three/);
 const failed=fixture({modelFailure:true});assert.equal((await failed.material()).code,500);assert.equal(failed.calls.length,1);assert.equal(failed.uploads.length,0);assert.equal(failed.saved.length,0);
 const empty=fixture({empty:true});assert.equal((await empty.material()).code,500);assert.equal(empty.uploads.length,0);
});
test('model list uses authenticated colid, filters by generation capability and never returns credentials',async()=>{
 const f=fixture(),res=await f.models();assert.equal(res.code,200);assert.deepEqual(JSON.parse(JSON.stringify(res.body.models)),['gemini-test']);assert.ok(f.queries.every(query=>query.colid===42));assert.doesNotMatch(JSON.stringify(res.body),/secret/);assert.equal((await fixture().models('bad')).code,401);
});
test('new options validate model IDs and prompt length and preserve legacy automatic model choice',()=>{
 assert.equal(helpers.generationOptions({}).model,'');assert.equal(helpers.generationOptions({model:'models/gemini-test'}).model,'gemini-test');assert.throws(()=>helpers.generationOptions({model:'../../bad?key=x'}),/model/);assert.throws(()=>helpers.generationOptions({additionalprompt:'x'.repeat(6001)}),/6,000/);
});

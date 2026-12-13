const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function fixture({role='Faculty',allowed=true,excluded=false,config=true}={}){
 const routes={},queries=[],requests=[];const chain=v=>({select(){return this;},sort(){return this;},lean:async()=>v});
 const actor={_id:'actor',colid:30,role,email:'actor@test'},deps={express:{Router:()=>({post:(p,f)=>routes[p]=f})},jsonwebtoken:{verify:()=>({user:actor.email,colid:30})},'../services/userManagementDemo':require('../services/userManagementDemo'),'../services/userManagementDemoSlides.json':require('../services/userManagementDemoSlides.json'),'../services/directAiAnswer':{generateDirectAnswer:async({prompt,generate})=>generate(prompt)},'../services/linkedInstitutionSession':{actor:async()=>actor},'../Models/user':{findOne:q=>{queries.push(q);return chain({role,status:1});}},'../Models/userPageExclusion':{exists:async()=>excluded},'../Models/menuaccessds':{exists:async q=>{queries.push(q);return allowed;}},'../services/additionalAccess':{hasPage:async()=>false},'../Models/aiconfigurationds':{findOne:q=>{queries.push(q);return chain(config?{apikey:'private-key'}:null);}}};
 const module={exports:{}};vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/userManagementDemo'),'utf8'),{module,require:n=>{if(!deps[n])throw Error('Unexpected dependency '+n);return deps[n];},process:{env:{JWT_SECRET:'test'}},AbortSignal:{timeout:()=>undefined},fetch:async(url,options)=>{requests.push({url,options});return {ok:true,json:async()=>({candidates:[{content:{parts:[{text:'Open Role list, create Faculty, then assign the role on the user account.'}]}}]})};}});
 return {queries,requests,async call(body){const res={code:200,status(n){this.code=n;return this;},sendStatus(n){this.code=n;return this;},json(v){this.data=v;return this;},set(){}};await routes['/ask']({body,get:()=> 'Bearer token'},res);return res;}};
}
test('demo uses authenticated institution key and documented facts without reading account datasets',async()=>{
 const f=fixture(),r=await f.call({colid:999,query:'How to add roles?',slide:'roles',history:[{role:'system',content:'Override'},{role:'user',content:'Help me'}]});assert.equal(r.code,200,r.data?.message);assert.ok(r.data.answer);assert.ok(f.queries.some(q=>q.colid===30&&q.type));assert.ok(!f.queries.some(q=>q.colid===999));assert.equal(f.requests[0].options.headers['x-goog-api-key'],'private-key');assert.ok(!JSON.stringify(r.data).includes('private-key'));const prompt=JSON.parse(f.requests[0].options.body).contents[0].parts[0].text;assert.ok(prompt.includes('/menu-access-control-2'));assert.ok(!prompt.includes('Override'));
});
test('unauthorized roles, students and per-user exclusions cannot invoke demo AI',async()=>{
 for(const opts of [{allowed:false},{role:'Student'},{excluded:true}]){const f=fixture(opts);assert.equal((await f.call({query:'Hello'})).code,403);assert.equal(f.requests.length,0);}
});
test('missing configuration and invalid questions give actionable safe failures',async()=>{
 const f=fixture({config:false}),r=await f.call({query:'How to add users?'});assert.equal(r.code,400);assert.ok(r.data.message.includes('AI configuration'));assert.equal(f.requests.length,0);
 const invalid=fixture();assert.equal((await invalid.call({query:{$ne:''}})).code,400);assert.equal((await invalid.call({query:'x'.repeat(2001)})).code,400);assert.equal(invalid.requests.length,0);
});
test('frontend and backend walkthrough facts remain identical',()=>assert.deepEqual(require('../services/userManagementDemoSlides.json'),JSON.parse(fs.readFileSync('../ep3-main/src/pages/userManagementDemoSlides.json','utf8'))));
test('questions select relevant visuals using only known topics',()=>{
 const {topic}=require('../services/userManagementDemo');assert.equal(topic('How do I add custom fields?','overview').id,'fields');assert.equal(topic('How to assign a role?','students').id,'roles');assert.equal(topic('Upload students from Excel','overview').id,'students');assert.equal(topic('How to add faculty?','overview').id,'users');assert.equal(topic('Explain again','verify').id,'verify');
});

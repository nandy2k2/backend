const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function fixture({role='All',allowed=false,excluded=false}={}){
 const routes={},queries=[],writes=[];let auth;
 let row={colid:42,active:'Yes',keycipher:'encrypted-key'};
 const Config={findOne:query=>{queries.push(query);return {select:()=>({lean:async()=>row})};},exists:async query=>{queries.push(query);return true;},findOneAndUpdate:(query,update)=>{queries.push(query);writes.push(update);row={...row,...update.$set};return {select:()=>({lean:async()=>row})};}};
 const deps={express:{Router:()=>({use:fn=>auth=fn,get:(path,...handlers)=>routes['GET '+path]=handlers,put:(path,...handlers)=>routes['PUT '+path]=handlers,post:(path,...handlers)=>routes['POST '+path]=handlers})},jsonwebtoken:{verify:()=>({colid:42,user:'admin@test'})},'../Models/user':{findOne:query=>{queries.push(query);return {select:()=>({lean:async()=>({_id:'u1',role,email:'admin@test',colid:42})})};}},'../Models/googletranslationconfigds':Config,'../Models/userPageExclusion':{exists:async()=>excluded},'../Models/menuaccessds':{exists:async()=>allowed},'../services/additionalAccess':{hasPage:async()=>false},'../services/googleTranslationSettings':{seal:(key,colid)=>`encrypted:${colid}:${key.length}`}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/uiLanguage'),'utf8'),{require:key=>deps[key],module:{exports:{}},process:{env:{JWT_SECRET:'test'}},console});
 return {queries,writes,async call(method,path,body={}){const req={body,get:()=> 'Bearer test'},res={code:200,status(code){this.code=code;return this;},json(data){this.data=data;}};let pass=false;await auth(req,res,()=>pass=true);if(pass)for(const handler of routes[method+' '+path]){let next=false;await handler(req,res,()=>next=true);if(!next)break;}return res;}};
}
test('configuration reads and writes use authenticated colid only and never return the saved key',async()=>{
 const f=fixture(),saved=await f.call('PUT','/configuration',{colid:99,apikey:'a-new-test-api-key',active:'Yes'});assert.equal(saved.code,200);assert.equal(saved.data.hasKey,true);assert.ok(!JSON.stringify(saved.data).includes('encrypted'));assert.equal(f.writes[0].$set.keycipher,'encrypted:42:18');assert.ok(f.queries.every(q=>q.colid===42));
 const read=await f.call('GET','/configuration');assert.equal(read.data.hasKey,true);assert.equal(read.data.apikey,undefined);assert.equal(read.data.keycipher,undefined);
});
test('existing key is preserved on blank edit and unauthorized or excluded roles cannot configure',async()=>{
 const f=fixture();assert.equal((await f.call('PUT','/configuration',{active:'No',apikey:''})).code,200);assert.equal(f.writes[0].$set.keycipher,undefined);
 for(const config of [{role:'Student'},{role:'Faculty'},{role:'All',excluded:true}])assert.equal((await fixture(config).call('GET','/configuration')).code,403);
 assert.equal((await fixture({role:'Faculty',allowed:true}).call('GET','/configuration')).code,200);
});
test('key encryption is authenticated to its institution and environment API key is not a fallback',async()=>{
 const previous=process.env.JWT_SECRET,previousApi=process.env.GOOGLE_CLOUD_TRANSLATION_API_KEY;process.env.JWT_SECRET='unit-test-authentication-secret';process.env.GOOGLE_CLOUD_TRANSLATION_API_KEY='global-key-must-not-be-used';
 const settings=require('../services/googleTranslationSettings'),model=require('../Models/googletranslationconfigds'),original=model.findOne;
 try{const cipher=settings.seal('institution-42-api-key',42);assert.notEqual(cipher,'institution-42-api-key');assert.equal(settings.open(cipher,42),'institution-42-api-key');assert.throws(()=>settings.open(cipher,43));
  model.findOne=query=>{assert.equal(query.colid,43);return {select:()=>({lean:async()=>null})};};assert.equal(await settings.getKey(43),'');
  const label=Object.values(require('../config/uiTranslationCatalog.json'))[0];let providerCalled=false;
  await assert.rejects(()=>require('../services/uiCloudTranslation').translate({colid:43,ids:[label.id],language:'hi',consent:true},{provider:async()=>{providerCalled=true;return [];}}),/not configured for this institution/);assert.equal(providerCalled,false);
 }finally{model.findOne=original;if(previous===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=previous;if(previousApi===undefined)delete process.env.GOOGLE_CLOUD_TRANSLATION_API_KEY;else process.env.GOOGLE_CLOUD_TRANSLATION_API_KEY=previousApi;}
});

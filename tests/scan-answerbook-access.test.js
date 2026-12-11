const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function fixture({allow=false,role='All',automatic=false,excluded=false}={}){
 const routes={},queries=[];let guard;const chain=value=>({select(){return this;},sort(){return this;},lean:async()=>value});
 const router={use(fn){guard=fn;},get(path,fn){routes[path]=fn;},post(path,fn){routes[path]=fn;}};
 const deps={express:{Router:()=>router},jsonwebtoken:{verify:()=>({colid:42,user:'staff@test'})},'../Models/user':{findOne:()=>chain({colid:42,email:'staff@test',role})},'../Models/conductexamds':{distinct:async(field,query)=>{queries.push(query);return ['2026-27'];},find:query=>{queries.push(query);return chain([{examcode:'E1'}]);}},'../Models/conductexamcourseds':{find:query=>{queries.push(query);return chain([{program:'Program',programcode:'P1',course:'Course',coursecode:'C1'}]);}},'../Models/conductexamrollds':{find:query=>{queries.push(query);return chain([{_id:'r1',regno:'R1'}]);}},'../Models/menuaccessds':{exists:async()=>allow},'../services/additionalAccess':{hasPage:async()=>false},'../services/scanAnswerbook':require('../services/scanAnswerbook')};
 const mod={exports:{}};const access=[];deps['../Models/userPageExclusion']={exists:async()=>excluded};deps['../Models/menuaccessds'].exists=async query=>{access.push(query.path);return allow===true||(allow==='auto'&&query.path==='/conduct-exam-scan-answerbook-auto')||(allow==='original'&&query.path==='/conduct-exam-scan-answerbook');};
 vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/scananswerbookctlrds'),'utf8'),{module:mod,require:name=>deps[name],process:{env:{JWT_SECRET:'test'}}});
 if(automatic)mod.exports.forPage('/conduct-exam-scan-answerbook-auto');
 const call=async path=>{const req={get:()=> 'Bearer mock',query:{colid:999,academicyear:'2026-27',examcode:'E1',programcode:'P1',coursecode:'C1',regno:'R1'}},res={statusCode:200,status(code){this.statusCode=code;return this;},json(data){this.data=data;}};let allowed=false;await guard(req,res,()=>{allowed=true;});if(allowed)await routes[path](req,res);return res;};
 return {call,queries,access};
}
test('options read Create Exam and Populate Exam Courses, always scoped to authenticated colid',async()=>{const f=fixture(),res=await f.call('/options');assert.equal(res.statusCode,200);assert.equal(res.data.programs[0].programcode,'P1');assert.equal(res.data.courses[0].coursecode,'C1');assert.ok(f.queries.every(query=>query.colid===42));});
test('lookup ignores forged colid and staff needs assigned page access',async()=>{const f=fixture();assert.equal((await f.call('/lookup')).statusCode,200);assert.equal(f.queries[0].colid,42);assert.equal(f.queries[0].regno,'R1');assert.equal((await fixture({role:'Faculty'}).call('/lookup')).statusCode,403);assert.equal((await fixture({role:'Faculty',allow:true}).call('/lookup')).statusCode,200);});
test('automatic copy checks its own page grant, keeps colid scope and supports Sysadmin',async()=>{
 const f=fixture({role:'Faculty',automatic:true,allow:'auto'});assert.equal((await f.call('/lookup')).statusCode,200);assert.equal(f.access[0],'/conduct-exam-scan-answerbook-auto');assert.equal(f.queries[0].colid,42);
 assert.equal((await fixture({role:'Faculty',automatic:true,allow:'original'}).call('/lookup')).statusCode,403);
 assert.equal((await fixture({role:'Faculty',allow:'auto'}).call('/lookup')).statusCode,403);
 assert.equal((await fixture({role:'Sysadmin',automatic:true}).call('/lookup')).statusCode,200);
 assert.equal((await fixture({role:'Faculty',automatic:true,allow:'auto',excluded:true}).call('/lookup')).statusCode,403);
});

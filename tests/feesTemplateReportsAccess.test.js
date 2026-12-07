const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function fixture({allow=false,extra=false,excluded=false,role='Finance',invalid=false}={}){
 let authenticate;const routes={},queries=[];
 const chain=value=>({select(){return this;},lean:async()=>value});
 const definitions={'daily-student':{path:'/daily-fee-collection-student-summary'},'admission-structure':{path:'/admission-year-wise-fees-structure-report'}};
 const deps={express:{Router:()=>({use:(_,fn)=>authenticate=fn,get:(path,fn)=>routes[path]=fn,post:(path,fn)=>routes[path]=fn})},jsonwebtoken:{verify:()=>{if(invalid)throw Error();return {user:'staff@test',colid:42};}},'../Models/user':{findOne:query=>{queries.push(query);return chain({colid:42,email:'staff@test',role});}},'../Models/insdetails':{findOne:query=>{queries.push(query);return chain({});}},'../services/feesTemplateReports':{definitions,options:async(kind,colid)=>{queries.push({colid});return {};},load:async(kind,colid)=>{queries.push({colid});return {rows:[]};}},'../Models/userPageExclusion':{exists:async()=>excluded},'../Models/menuaccessds':{exists:async query=>{queries.push(query);return allow;}},'../services/additionalAccess':{hasPage:async()=>extra}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/feesTemplateReports'),'utf8'),{module:{exports:{}},require:name=>deps[name],process:{env:{JWT_SECRET:'test'}},String,Number,Object,Error});
 return {queries,async request(kind,body){const req={params:{kind},body,get:()=> 'Bearer test'},res={statusCode:200,status(value){this.statusCode=value;return this;},json(value){this.data=value;}};let next=false;await authenticate(req,res,()=>next=true);if(next)await routes['/:kind/search'](req,res);return res;}};
}
test('page permissions, additional access, exclusions and JWT are enforced',async()=>{
 const body={from:'2026-12-01',to:'2026-12-07'};
 assert.equal((await fixture().request('daily-student',body)).statusCode,403);assert.equal((await fixture({invalid:true}).request('daily-student',body)).statusCode,401);assert.equal((await fixture({extra:true}).request('daily-student',body)).statusCode,200);assert.equal((await fixture({role:'All',excluded:true}).request('daily-student',body)).statusCode,403);
});
test('client colid is ignored, required criteria checked, unknown report names rejected',async()=>{
 const f=fixture({allow:true});assert.equal((await f.request('daily-student',{colid:99,from:'2026-12-01',to:'2026-12-07'})).statusCode,200);assert.ok(f.queries.every(query=>query.colid===42));assert.equal((await f.request('daily-student',{})).statusCode,400);assert.equal((await f.request('admission-structure',{})).statusCode,400);assert.equal((await f.request('__proto__',{})).statusCode,404);
});

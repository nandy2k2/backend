const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const selected={academicyear:'2026',exam:'Final',examcode:'E1',program:'Science',programcode:'P1',course:'Maths',coursecode:'M1'};
function fixture({allow=true,excluded=false,invalid=false,auditFailure=false}={}){
 let auth;const routes={},queries=[],writes=[],audits=[];
 const session={withTransaction:async fn=>{try{await fn();}catch(error){writes.length=0;audits.length=0;throw error;}},endSession:async()=>{}};
 const deps={express:{Router:()=>({use:fn=>auth=fn,get:(path,fn)=>routes[path]=fn,post:(path,fn)=>routes[path]=fn})},jsonwebtoken:{verify:()=>{if(invalid)throw Error();return {user:'staff@test',colid:42};}},mongoose:{startSession:async()=>session},'../Models/user':{findOne:query=>{queries.push(query);return {select(){return this;},lean:async()=>({_id:'staff',colid:42,email:'staff@test',role:'Finance'})};}},'../Models/conductexamrollds':{aggregate:async pipeline=>{queries.push(pipeline[0].$match);return [{_id:selected}];},updateMany:async(filter,update,options)=>{assert.equal(options.session,session);assert.equal(options.runValidators,true);writes.push({filter,update});return {matchedCount:650,modifiedCount:650};}},'../Models/examrollcoursechangeauditds':{create:async(rows,options)=>{assert.equal(options.session,session);if(auditFailure)throw Error('Audit unavailable');audits.push(...rows);}},'../Models/userPageExclusion':{exists:async()=>excluded},'../Models/menuaccessds':{exists:async()=>allow},'../services/additionalAccess':{hasPage:async()=>false}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/examrollCourseEdit'),'utf8'),{module:{exports:{}},require:name=>deps[name],process:{env:{JWT_SECRET:'test'}},Object,String,Number,Error});
 return {queries,writes,audits,async call(path,body={}){const req={query:body,body,get:()=> 'Bearer test'},res={code:200,status(value){this.code=value;return this;},json(data){this.data=data;}};let next=false;await auth(req,res,()=>next=true);if(next)await routes[path](req,res);return res;}};
}
test('updates every matching roll using exact selected context and authenticated colid, only changing course fields',async()=>{
 const f=fixture(),res=await f.call('/rename',{...selected,colid:99,newcourse:'New Maths',newcoursecode:'NEW'});assert.equal(res.code,200);assert.equal(res.data.modified,650);assert.deepEqual(JSON.parse(JSON.stringify(f.writes[0].filter)),{...selected,colid:42});assert.deepEqual(JSON.parse(JSON.stringify(f.writes[0].update)),{$set:{course:'New Maths',coursecode:'NEW'}});assert.equal(f.audits[0].actor,'staff@test');assert.equal(f.audits[0].selection.coursecode,'M1');assert.equal(f.audits[0].modified,650);
});
test('audit and bulk update are in one transaction and failure rolls back both',async()=>{const f=fixture({auditFailure:true}),res=await f.call('/rename',{...selected,newcourse:'New',newcoursecode:'NEW'});assert.equal(res.code,400);assert.equal(f.writes.length,0);assert.equal(f.audits.length,0);});
test('rejects incomplete selections, unchanged values, expired login, exclusions and missing page permission',async()=>{
 const f=fixture();assert.equal((await f.call('/rename',{newcourse:'New',newcoursecode:'NEW'})).code,400);assert.equal((await f.call('/rename',{...selected,newcourse:'Maths',newcoursecode:'M1'})).code,400);assert.equal(f.writes.length,0);
 for(const config of [{invalid:true},{excluded:true},{allow:false}])assert.notEqual((await fixture(config).call('/rename',{})).code,200);
});
test('dropdowns come from institution-scoped examroll values, not other users or course masters',async()=>{const f=fixture(),res=await f.call('/options',{colid:99});assert.equal(res.code,200);assert.ok(f.queries.every(query=>query.colid===42));assert.equal(res.data.rows[0].coursecode,'M1');});
test('classification updates only chosen fields across selected courses with authenticated colid and audit',async()=>{
 const f=fixture(),courses=[{course:'Maths',coursecode:'M1'},{course:'Science',coursecode:'S1'}];
 const res=await f.call('/classification',{...selected,colid:99,courses,fields:['papertype','coursetype','subjecttype'],value:'Lab'});
 assert.equal(res.code,200);assert.equal(res.data.modified,650);
 const write=JSON.parse(JSON.stringify(f.writes[0]));
 assert.deepEqual(write.filter,{academicyear:'2026',exam:'Final',examcode:'E1',program:'Science',programcode:'P1',colid:42,$or:courses});
 assert.deepEqual(write.update,{$set:{papertype:'Lab',coursetype:'Lab',subjecttype:'Lab'}});
 assert.equal(f.audits[0].operation,'classification');assert.equal(f.audits[0].classificationvalue,'Lab');
});
test('classification rejects missing context, courses, invalid fields and invalid type and rolls back audit failures',async()=>{
 const body={...selected,courses:[{course:'Maths',coursecode:'M1'}],fields:['papertype'],value:'Practical'};
 for(const patch of [{academicyear:''},{courses:[]},{courses:[{course:'Maths'}]},{fields:['type']},{fields:[]},{value:'Other'}]){
  const f=fixture();assert.equal((await f.call('/classification',{...body,...patch})).code,400);assert.equal(f.writes.length,0);
 }
 const f=fixture({auditFailure:true});assert.equal((await f.call('/classification',body)).code,400);assert.equal(f.writes.length,0);
});

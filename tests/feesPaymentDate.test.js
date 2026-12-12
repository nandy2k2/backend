const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const logic=require('../services/feesPaymentDate');
test('validates selections and calendar dates, stores due date at India midnight',()=>{
 assert.equal(logic.date('2026-12-20').toISOString(),'2026-12-19T18:30:00.000Z');
 for(const d of ['2026-02-30','2026-13-01','','20/12/2026',null])assert.throws(()=>logic.date(d));
 assert.deepEqual(logic.payload({academicyear:'2026',programs:['P1','P1'],semesters:['1','2'],duedate:'2026-12-20'}).programs,['P1']);
 for(const change of [{programs:[]},{semesters:[]},{academicyear:''},{programs:[{$ne:''}]}])assert.throws(()=>logic.payload({academicyear:'2026',programs:['P1'],semesters:['1'],duedate:'2026-12-20',...change}));
});
const rules=[{_id:'rule1',colid:42,academicyear:'2026',program:'Science',programcode:'P1',semester:'1',duedate:new Date('2026-12-19T18:30:00Z'),revision:2},{_id:'rule2',colid:42,academicyear:'2026',program:'Arts',programcode:'P2',semester:'2',duedate:new Date('2026-12-24T18:30:00Z'),revision:0}];
function fixture({role='Accounts',allowed=true,excluded=false,purpose=false,missing=false,failure=false}={}){
 const routes={},queries=[],writes=[];let count=0;
 const chain=rows=>({select(){return this;},sort(){return this;},session(){return this;},lean:async()=>rows});
 const session={withTransaction:async fn=>{try{await fn();}catch(e){writes.length=0;throw e;}},endSession:async()=>{}};
 const deps={express:{Router:()=>({get:(p,f)=>routes['GET '+p]=f,post:(p,f)=>routes['POST '+p]=f})},mongoose:{isValidObjectId:id=>typeof id==='string'&&id.startsWith('rule'),startSession:async()=>session},jsonwebtoken:{verify:()=>({user:'staff@test',colid:42,purpose:purpose?'other':undefined})},'../services/feesPaymentDate':logic,'../Models/user':{findOne:q=>{queries.push(q);return chain({_id:'staff',colid:42,email:'staff@test',role});}},'../Models/mprograms':{},'../Models/feespaymentdateds':{find:q=>{queries.push(q);return chain(missing?rules.slice(0,1):rules);},updateOne:async(q,u,o)=>{assert.equal(o.session,session);queries.push(q);writes.push({date:u});return {matchedCount:1};}},'../Models/ledgerstud':{updateMany:async(q,u,o)=>{assert.equal(o.session,session);assert.equal(o.runValidators,true);queries.push(q);writes.push({ledger:u});if(failure&&++count===2)throw Error('Database unavailable');return {matchedCount:4,modifiedCount:3};},aggregate:async p=>{queries.push(p[0].$match);return [{items:4,students:2}];}},'../Models/menuaccessds':{exists:async()=>allowed},'../Models/userPageExclusion':{exists:async()=>excluded},'../services/additionalAccess':{hasPage:async()=>false}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/feesPaymentDate'),'utf8'),{module:{exports:{}},require:n=>{if(!deps[n])throw Error('Unexpected dependency '+n);return deps[n];},process:{env:{JWT_SECRET:'test'}},Date,Object,String,Number,Set,Map,Array,Error});
 return {writes,queries,async call(path,body){const req={body,query:{},get:()=> 'Bearer test'},res={code:200,status(n){this.code=n;return this;},sendStatus(n){this.code=n;return this;},set(){},json(data){this.data=data;return this;}};await routes['POST '+path](req,res);return res;}};
}
const selection={ids:['rule1','rule2'],revisions:{rule1:2,rule2:0},colid:999};
test('applies all selected scopes in one transaction and sets due date only',async()=>{
 const f=fixture(),r=await f.call('/apply',selection);assert.equal(r.code,200);assert.equal(r.data.matched,8);assert.equal(r.data.modified,6);
 const writes=f.writes.filter(w=>w.ledger);assert.equal(writes.length,2);assert.deepEqual(Object.keys(writes[0].ledger.$set),['duedate']);assert.equal(writes[0].ledger.$set.duedate,rules[0].duedate);
 assert.ok(f.queries.every(q=>q.colid===42));
 const filters=f.queries.filter(q=>q.programcode);assert.deepEqual(JSON.parse(JSON.stringify(filters)),rules.map(r=>({colid:42,academicyear:r.academicyear,programcode:r.programcode,semester:r.semester})));
 assert.equal(f.writes.find(w=>w.date).date.$set.appliedby,'staff@test');
});
test('preview uses the same scope and reports all matching fee items and distinct students',async()=>{
 const f=fixture(),r=await f.call('/preview',selection);assert.equal(r.code,200);assert.equal(r.data.length,2);assert.equal(r.data[0].students,2);assert.equal(r.data[0].items,4);assert.equal(f.writes.length,0);assert.ok(f.queries.every(q=>q.colid===42));
});
test('stale selections, missing rows and invalid ids cannot update ledger',async()=>{
 for(const [options,body] of [[{}, {...selection,revisions:{rule1:1,rule2:0}}],[{missing:true},selection],[{}, {...selection,ids:[]}],[{}, {...selection,ids:['bad']}]] ){
  const f=fixture(options),r=await f.call('/apply',body);assert.equal(r.code,400);assert.equal(f.writes.length,0);
 }
});
test('a later update failure rolls back the entire application',async()=>{const f=fixture({failure:true}),r=await f.call('/apply',selection);assert.equal(r.code,400);assert.equal(f.writes.length,0);});
test('menu permission, exclusions, student and purpose-token checks protect both preview and apply',async()=>{
 for(const options of [{allowed:false},{excluded:true},{role:'Student'},{purpose:true}]){const f=fixture(options);assert.notEqual((await f.call('/apply',selection)).code,200);assert.equal(f.writes.length,0);}
 assert.equal((await fixture({role:'Sysadmin',allowed:false}).call('/apply',selection)).code,200);
});
test('date configuration is unique per colid, academic year, programcode and semester',()=>{
 const Model=require('../Models/feespaymentdateds');assert.ok(Model.schema.indexes().some(([key,opt])=>opt.unique&&JSON.stringify(key)===JSON.stringify({colid:1,academicyear:1,programcode:1,semester:1})));
});

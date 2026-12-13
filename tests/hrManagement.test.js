const test=require('node:test'),assert=require('node:assert/strict'),logic=require('../services/hrManagement');
const people=[{_id:'a',name:'Approver A',email:'a@test',role:'Manager',status:1},{_id:'b',name:'Approver B',email:'b@test',role:'HR',status:1}];
const fs=require('node:fs'),vm=require('node:vm'),mongoose=require('mongoose');
const flow={active:'Yes',roles:['Faculty'],institution:'College',department:'Science',levels:people.map(p=>({userid:p._id,title:p.role}))};
test('workflow eligibility respects role, institution, department and active scope',()=>{
 const u={role:'Faculty',institution:'College',department:'Science'};assert.ok(logic.matches(flow,u));
 for(const key of ['role','institution','department'])assert.equal(logic.matches(flow,{...u,[key]:'Other'}),false);
 assert.equal(logic.matches({...flow,active:'No'},u),false);assert.ok(logic.matches({active:'Yes'},u));
});
test('routes reject self approval, duplicate users, missing staff and disabled accounts',()=>{
 assert.deepEqual(logic.route(flow,people,'employee').map(p=>p.userid),['a','b']);
 assert.throws(()=>logic.route(flow,people,'a'));assert.throws(()=>logic.route({...flow,levels:[flow.levels[0],flow.levels[0]]},people,'employee'));
 assert.throws(()=>logic.route(flow,people.slice(0,1),'employee'));
 for(const patch of [{role:'Student'},{status:0},{isdisabled:'Yes'},{email:''}])assert.throws(()=>logic.route(flow,[{...people[0],...patch},people[1]],'employee'));
});
test('approval is sequential, assigned-only and final decision is explicit',()=>{
 const row={kind:'NoDues',status:'Pending approval',employeeid:'employee',levels:logic.route(flow,people,'employee'),step:0};
 assert.throws(()=>logic.approve(row,'b','Approved'));assert.throws(()=>logic.approve(row,'a','Something'));
 Object.assign(row,logic.approve(row,'a','Approved'));assert.equal(row.status,'Pending approval');assert.equal(row.currentreviewerid,'b');
 Object.assign(row,logic.approve(row,'b','Approved'));assert.equal(row.status,'Approved');assert.ok(row.approvedat);assert.throws(()=>logic.approve(row,'b','Approved'));
 assert.equal(logic.approve({...row,status:'Pending approval',step:0},'a','Rejected').status,'Rejected');
});
test('certificate requires every approval from the current attempt and correct actor',()=>{
 const row={kind:'NoDues',status:'Approved',attempt:2,levels:logic.route(flow,people,'employee'),history:people.map((p,i)=>({attempt:2,event:'Reviewed',decision:'Approved',level:i+1,actorid:p._id}))};
 assert.ok(logic.ready(row));assert.equal(logic.ready({...row,kind:'Disciplinary'}),false);assert.equal(logic.ready({...row,status:'Draft'}),false);
 assert.equal(logic.ready({...row,history:row.history.slice(0,1)}),false);
 assert.equal(logic.ready({...row,attempt:3}),false);assert.equal(logic.ready({...row,levels:[]}),false);
 assert.equal(logic.ready({...row,history:row.history.map(h=>({...h,actorid:'other'}))}),false);
});
test('dynamic filters cannot override tenant, identity or inject Mongo operators',()=>{
 assert.deepEqual(logic.filters({filters:[{field:'department',values:['Science']}] }),{department:{$in:['Science']}});
 for(const field of ['colid','employeeid','$where'])assert.throws(()=>logic.filters({filters:[{field,values:['x']}]}));
 assert.throws(()=>logic.filters({filters:[{field:'status',values:[{$ne:''}]}]}));
});
test('dates preserve India timezone and inclusive report boundaries',()=>{
 assert.equal(logic.date('2026-12-13T10:20:30+05:30').toISOString(),'2026-12-13T04:50:30.000Z');
 const r=logic.range({from:'2026-12-13',to:'2026-12-13'}).createdAt;
 assert.equal(r.$gte.toISOString(),'2026-12-12T18:30:00.000Z');assert.equal(r.$lte.toISOString(),'2026-12-13T18:29:59.999Z');
 assert.throws(()=>logic.date('2026-02-30T12:00:00Z'));assert.throws(()=>logic.date('2026-12-13T12:00:00'));assert.throws(()=>logic.range({from:'2026-12-14',to:'2026-12-13'}));
});
test('evidence is bounded, HTTP-only and comments required for adverse decisions',()=>{
 assert.equal(logic.documents([{url:'https://files.test/evidence.pdf',name:'Evidence'}])[0].name,'Evidence');
 for(const url of ['javascript:alert(1)','https://user:pass@files.test/test'])assert.throws(()=>logic.documents([{url}]));
 assert.throws(()=>logic.documents(Array.from({length:21},()=>({url:'https://files.test/x'}))));
 assert.throws(()=>logic.comment({},true));assert.doesNotThrow(()=>logic.comment({documents:[{url:'https://files.test/x'}]},true));
 assert.throws(()=>logic.content({title:'',eventdate:'2026-12-13T00:00:00Z'}));
});
test('models retain scoped uniqueness and isolated HR collections',()=>{
 const {Workflow,Service,Case}=require('../Models/hrmanagementds');
 assert.ok(Workflow.schema.indexes().some(([keys,o])=>o.unique&&keys.colid&&keys.kind&&keys.name));
 assert.ok(Case.schema.indexes().some(([keys,o])=>o.unique&&keys.colid&&keys.kind&&keys.initiatorid&&keys.requestkey));
 assert.ok(Service.schema.path('documents'));assert.ok(Case.schema.path('history'));assert.ok(Case.schema.path('closure.text'));assert.ok(Case.schema.path('clarification.text'));
});
function controllerFixture({role='All',status='Pending approval',kind='NoDues',own=false,allowed=true}={}){
 const routes={},queries=[],notices=[],writes=[];
 const actor={_id:new mongoose.Types.ObjectId('000000000000000000000001'),colid:42,name:'HR officer',email:'hr@test',role,status:1};
 const subject=new mongoose.Types.ObjectId(own?String(actor._id):'000000000000000000000002');
 const row={_id:new mongoose.Types.ObjectId('000000000000000000000003'),colid:42,kind,employeeid:subject,employee:'Employee',employeeemail:'employee@test',initiatorid:actor._id,initiatoremail:actor.email,title:'Clearance',status,actionstatus:'Pending',revision:1,step:0,attempt:1,levels:[{userid:String(actor._id),name:actor.name,email:actor.email,title:'HR'}],currentreviewerid:String(actor._id),history:status==='Approved'?[{event:'Reviewed',decision:'Approved',level:1,attempt:1,actorid:String(actor._id)}]:[],certificate:{},save:async()=>writes.push('save'),toObject(){return {...this};}};
 const chain=value=>({select(){return this;},session(){return this;},lean:async()=>value,then:(r,j)=>Promise.resolve(value).then(r,j)});
 const Case={findOne:q=>{queries.push(q);if(q.colid!==42||q.employeeid&&String(q.employeeid)!==String(subject)||q.status&&typeof q.status==='string'&&q.status!==row.status||q.revision&&q.revision!==row.revision)return chain(null);return chain(row);},aggregate:async p=>{queries.push(p[0].$match);return [{rows:[],count:[],status:[],department:[]}];}};
 const multer=()=>({single:()=>()=>{}});multer.memoryStorage=()=>({});
 const deps={express:{Router:()=>({get:(p,f)=>routes['GET '+p]=f,post:(p,f)=>routes['POST '+p]=f})},mongoose:{...mongoose,startSession:async()=>({withTransaction:async fn=>fn(),endSession:async()=>{}})},jsonwebtoken:{verify:()=>({user:actor.email,colid:42})},multer,
 '../Models/hrmanagementds':{Case,Workflow:{},Service:{}},'../Models/user':{findOne:()=>chain(actor)},'../services/hrManagement':logic,
 '../services/linkedInstitutionSession':{actor:async()=>actor},'../Models/userPageExclusion':{exists:async()=>false},'../Models/menuaccessds':{exists:async()=>allowed},'../services/additionalAccess':{hasPage:async()=>false},
 '../Models/userinboxnotification':{create:async value=>notices.push(value)},'../Models/insdetails':{findOne:()=>chain({institutionname:'College',address:'Campus'})}};
 const module={exports:{}};vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/hrManagement'),'utf8'),{module,require:n=>{if(!deps[n])throw Error('Missing '+n);return deps[n];},process:{env:{JWT_SECRET:'test'}},Date,String,Number,RegExp,Set,Object,Array,Error});
 return {actor,row,queries,writes,notices,async call(path,body={},query={},method='POST'){const res={code:200,status(n){this.code=n;return this;},sendStatus(n){this.code=n;return this;},set(){},json(value){this.data=value;return this;}};await routes[method+' '+path]({body,query,params:{id:String(row._id)},get:()=> 'Bearer mock'},res);return res;}};
}
test('real controller review persists audit and notification, blocks duplicate/stale decisions',async()=>{
 const f=controllerFixture();const r=await f.call('/nd/review/:id',{revision:1,decision:'Approved',text:'Checked'});assert.equal(r.code,200,r.data?.message);assert.equal(f.row.status,'Approved');assert.equal(f.row.history.at(-1).event,'Reviewed');assert.equal(f.notices.length,1);
 assert.notEqual((await f.call('/nd/review/:id',{revision:1,decision:'Approved'})).code,200);
});
test('real controller prevents self-approval and unauthorized/student use',async()=>{
 const self=controllerFixture({own:true});assert.notEqual((await self.call('/nd/review/:id',{revision:1,decision:'Approved'})).code,200);assert.equal(self.writes.length,0);
 for(const role of ['Student','Faculty']){const f=controllerFixture({role,allowed:false});assert.equal((await f.call('/nd/review/:id',{revision:1,decision:'Approved'})).code,403);assert.equal(f.writes.length,0);}
});
test('real controller clarification is owner-only and precedes approval',async()=>{
 const f=controllerFixture({kind:'Disciplinary',status:'Awaiting clarification',own:true});const r=await f.call('/disciplinary/clarify/:id',{revision:1,text:'Explanation'});assert.equal(r.code,200,r.data?.message);assert.equal(f.row.status,'Pending approval');assert.equal(f.row.clarification.text,'Explanation');assert.equal(f.notices.length,1);
 const other=controllerFixture({kind:'Disciplinary',status:'Awaiting clarification'});assert.notEqual((await other.call('/disciplinary/clarify/:id',{revision:1,text:'Other'})).code,200);
});
test('real controller closes only approved actions, preserving details and actor',async()=>{
 const f=controllerFixture({kind:'Disciplinary',status:'Approved'});const r=await f.call('/disciplinary/close/:id',{revision:1,text:'Warning delivered',actiondate:'2026-12-13T10:00:00+05:30'});assert.equal(r.code,200,r.data?.message);assert.equal(f.row.status,'Closed');assert.equal(f.row.closure.email,'hr@test');assert.equal(f.row.history.at(-1).event,'Action closed');
 const pending=controllerFixture({kind:'Disciplinary'});assert.notEqual((await pending.call('/disciplinary/close/:id',{revision:1,text:'No',actiondate:'2026-12-13T10:00:00Z'})).code,200);
});
test('real controller certificate is approved-only and reuses existing issuance',async()=>{
 const f=controllerFixture({status:'Approved'});const ids=[String(f.row._id)];assert.equal((await f.call('/nd/certificates',{ids,view:'ndAdmin'})).code,200);const number=f.row.certificate.number;assert.ok(number);assert.equal(f.writes.length,1);assert.equal((await f.call('/nd/certificates',{ids,view:'ndAdmin'})).code,200);assert.equal(f.row.certificate.number,number);assert.equal(f.writes.length,1);
 const pending=controllerFixture();assert.notEqual((await pending.call('/nd/certificates',{ids:[String(pending.row._id)],view:'ndAdmin'})).code,200);
});
test('real controller reports enforce tenant/owner and cast selected employee for aggregation',async()=>{
 const f=controllerFixture({own:true});const r=await f.call('/nd/search',{view:'ndTrack',employeeid:String(f.actor._id),colid:99});assert.equal(r.code,200,r.data?.message);const q=f.queries[0].$and;assert.equal(q[0].colid,42);assert.equal(String(q[0].employeeid),String(f.actor._id));assert.ok(q.at(-1).employeeid instanceof mongoose.Types.ObjectId);
});

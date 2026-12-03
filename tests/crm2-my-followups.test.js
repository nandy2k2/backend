const test=require('node:test'),assert=require('node:assert/strict');
const {buildDays}=require('../utils/crm2MyFollowups'),{followupRanges}=require('../utils/crm2FollowupDays');
const router=require('../controllers/crm2myfollowupsctlrds'),User=require('../Models/user'),{Lead}=require('../Models/crm2ds'),{Task}=require('../Models/crm2leadrecordsds'),jwt=require('jsonwebtoken');
const now=new Date('2026-12-02T09:00:00Z');
test('lead dates and pending tasks are unioned without counting the same lead twice in a day',()=>{
 const leads=[{_id:'a',colid:42,name:'Ann',followupdate:'2026-12-02T10:00:00Z'},{_id:'b',colid:42,name:'Bob',followupdate:null},{_id:'c',colid:42,name:'Closed task'}];
 const tasks=[{_id:'t1',leadid:'a',colid:42,task:'Call',status:'Open',duedate:'2026-12-02T11:00:00Z'},{_id:'t2',leadid:'a',colid:42,task:'Email',status:'Pending',duedate:'2026-12-03T11:00:00Z'},{_id:'t3',leadid:'b',colid:42,task:'Visit',status:'Open',duedate:'2026-12-04T11:00:00Z'},{leadid:'c',colid:42,status:'Closed',duedate:'2026-12-02T11:00:00Z'},{leadid:'c',colid:99,status:'Open',duedate:'2026-12-02T11:00:00Z'}];
 const days=buildDays(leads,tasks,now);assert.deepEqual(days.map(day=>day.count),[1,1,1]);assert.equal(days[0].rows[0].reasons.length,2);assert.equal(days[1].rows[0]._id,'a');assert.equal(days[2].rows[0]._id,'b');assert.equal(days[2].date,'2026-12-04');
});
test('all three days use India midnight with an exclusive end across a year boundary',()=>{
 const clock=new Date('2026-12-31T19:00:00Z'),ranges=followupRanges(clock);
 assert.equal(ranges.today.$gte.toISOString(),'2026-12-31T18:30:00.000Z');assert.equal(ranges.dayAfter.$lt.toISOString(),'2027-01-03T18:30:00.000Z');
 const days=buildDays([{_id:'a',colid:42,followupdate:ranges.tomorrow.$gte},{_id:'b',colid:42,followupdate:ranges.dayAfter.$lt}],[],clock);assert.deepEqual(days.map(day=>day.count),[0,1,0]);
});
function setup(t,role='Counselor'){
 t.mock.method(jwt,'verify',()=>({colid:42,user:'me@example.com'}));
 t.mock.method(User,'findOne',query=>{assert.equal(query.colid,42);return {select:()=>({lean:async()=>({colid:42,email:'me@example.com',role})})};});
}
async function call(path,query={},params={},selectedRouter=router){
 let data,status=200;await selectedRouter.stack.find(layer=>layer.route?.path===path).route.stack[0].handle({get:()=> 'Bearer token',query,params},{status(value){status=value;return this;},json(value){data=value;}});return {status,data};
}
test('report queries are institution- and owner-scoped and have no arbitrary row cap',async t=>{
 setup(t);let leadQuery,taskQuery,projection;
 t.mock.method(Lead,'distinct',async(field,query)=>{assert.equal(field,'_id');assert.equal(query.colid,42);return ['own-lead'];});
 t.mock.method(Task,'find',query=>{taskQuery=query;return {select:()=>({lean:async()=>[{leadid:'own-lead',colid:42,status:'Open',duedate:new Date()}]})};});
 t.mock.method(Lead,'find',query=>{leadQuery=query;return {select:value=>{projection=value;return {lean:async()=>[]};}};});
 const result=await call('/',{colid:99,user:'spoof@example.com',academicyear:'2026-27'});assert.equal(result.status,200);assert.equal(leadQuery.$and[0].colid,42);assert.ok(leadQuery.$and[0].counselloremail.test('ME@example.com'));assert.ok(!leadQuery.$and[0].counselloremail.test('other@example.com'));assert.equal(taskQuery.colid,42);assert.deepEqual(taskQuery.leadid.$in,['own-lead']);assert.deepEqual(taskQuery.status.$in,['Open','Pending']);assert.equal(+taskQuery.duedate.$lt-+taskQuery.duedate.$gte,3*86400000);assert.ok(!projection.includes('password'));assert.equal(result.data.days.length,3);
});
test('telecallers use their assigned leads and cannot open other users leads',async t=>{
 setup(t,'Telecaller');let query;t.mock.method(Lead,'findOne',value=>{query=value;return {select:()=>({lean:async()=>null})};});
 const result=await call('/lead/:id',{colid:99},{id:'111111111111111111111111'});assert.equal(result.status,404);assert.equal(query.colid,42);assert.ok(query.telecalleremail.test('me@example.com'));assert.equal(query.counselloremail,undefined);
});
test('admin followup includes other users but never other institutions and does not apply ownership filters',async t=>{
 setup(t,'All');const adminRouter=router.createRouter({admin:true});let scope,taskQuery;
 t.mock.method(Task,'find',query=>{taskQuery=query;return {select:()=>({lean:async()=>[]})};});
 t.mock.method(Lead,'distinct',()=>{throw Error('Admin report must not load all lead IDs');});
 t.mock.method(Lead,'find',query=>{scope=query.$and[0];return {select:()=>({lean:async()=>[{_id:'a',colid:42,name:'Own lead',counselloremail:'me@example.com',followupdate:new Date()},{_id:'b',colid:42,name:'Other lead',counselloremail:'other@example.com',followupdate:new Date()}]})};});
 const result=await call('/',{colid:99,user:'foreign@example.com'}, {},adminRouter);assert.equal(result.status,200);assert.equal(result.data.ownership,'admin');assert.equal(result.data.days.reduce((total,day)=>total+day.count,0),2);assert.deepEqual(scope,{colid:42});assert.equal(taskQuery.colid,42);assert.equal(taskQuery.leadid,undefined);
});
test('My Follow up remains owner-scoped for All role even with forged admin parameters',async t=>{
 setup(t,'All');let scope;t.mock.method(Lead,'distinct',async(field,query)=>{scope=query;return [];});t.mock.method(Task,'find',()=>({select:()=>({lean:async()=>[]})}));t.mock.method(Lead,'find',()=>({select:()=>({lean:async()=>[]})}));
 const result=await call('/',{admin:'true',all:'true',user:'other@example.com',colid:99});assert.equal(result.status,200);assert.ok(scope.counselloremail.test('me@example.com'));assert.ok(!scope.counselloremail.test('other@example.com'));assert.equal(scope.colid,42);assert.equal(result.data.ownership,'counsellor');
});
test('admin followup requires explicit page access for roles other than All',async t=>{
 setup(t);t.mock.method(require('../Models/menuaccessds'),'exists',async query=>{assert.equal(query.path,'/crm2-admin-followup');assert.equal(query.colid,42);return false;});t.mock.method(require('../services/additionalAccess'),'hasPage',async()=>false);
 const result=await call('/',{}, {},router.createRouter({admin:true}));assert.equal(result.status,403);assert.match(result.data.message,/access is required/);
});
test('admin lead details allow another counsellor lead only within the logged-in institution',async t=>{
 setup(t,'All');let scope;t.mock.method(Lead,'findOne',query=>{scope=query;return {select:()=>({lean:async()=>({_id:query._id,name:'Other lead',colid:42})})};});
 const result=await call('/lead/:id',{colid:99},{id:'111111111111111111111111'},router.createRouter({admin:true}));assert.equal(result.status,200);assert.equal(scope.colid,42);assert.equal(scope.counselloremail,undefined);
});
test('admin counsellor filter scopes lead dates and tasks to the selected institution user',async t=>{
 setup(t,'All');let owned,taskQuery,leadQuery;
 t.mock.method(User,'exists',async query=>{assert.equal(query.colid,42);assert.ok(query.email.test('OTHER@example.com'));return true;});
 t.mock.method(Lead,'distinct',async(field,query)=>{owned=query;return ['selected-lead'];});
 t.mock.method(Task,'find',query=>{taskQuery=query;return {select:()=>({lean:async()=>[]})};});
 t.mock.method(Lead,'find',query=>{leadQuery=query;return {select:()=>({lean:async()=>[]})};});
 const result=await call('/',{counselloremail:'OTHER@example.com',academicyear:'2026-27',colid:99},{},router.createRouter({admin:true}));
 assert.equal(result.status,200);assert.ok(owned.counselloremail.test('other@example.com'));assert.ok(!owned.counselloremail.test('me@example.com'));assert.equal(owned.colid,42);assert.deepEqual(taskQuery.leadid.$in,['selected-lead']);assert.equal(leadQuery.$and[0],owned);assert.equal(result.data.counselloremail,'other@example.com');
});
test('admin options come from institution user master and foreign counsellors are rejected',async t=>{
 setup(t,'All');t.mock.method(require('../Models/mprograms'),'distinct',async(field,query)=>{assert.equal(query.colid,42);return ['2026-27'];});
 t.mock.method(User,'find',query=>{assert.equal(query.colid,42);assert.equal(query.role.$not.source,'^Student$');return {select:()=>({sort:()=>({lean:async()=>[{name:'Other',email:'other@example.com'}]})})};});
 const adminRouter=router.createRouter({admin:true});const result=await call('/options',{colid:99},{},adminRouter);assert.equal(result.data.counsellors[0].email,'other@example.com');
 t.mock.method(User,'exists',async()=>false);const denied=await call('/',{counselloremail:'foreign@example.com'},{},adminRouter);assert.equal(denied.status,400);assert.match(denied.data.message,/this institution/);
});

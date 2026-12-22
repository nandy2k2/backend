const test=require('node:test'),assert=require('node:assert/strict'),jwt=require('jsonwebtoken');
const User=require('../Models/user'),Program=require('../Models/mprograms'),{Lead}=require('../Models/crm2ds'),{Token}=require('../Models/crm2campusqueue'),Application=require('../Models/admissionapplicationdynamic');
const access=require('../services/crm2PageAccess'),A='111111111111111111111111',B='222222222222222222222222',C='333333333333333333333333';
let allowed=true;access.canOpen=async()=>allowed;
const leads=require('../controllers/crm2ctlrds'),router=require('../controllers/crm2walkinleads');
const chain=v=>({select(){return this;},sort(){return this;},skip(){return this;},limit(){return this;},lean:async()=>v});
const run=async(method,path,req={})=>{let status=200,data;const res={status(c){status=c;return res;},json(d){data=d;}};await router.stack.find(l=>l.route?.path===path&&l.route.methods[method]).route.stack.at(-1).handle({query:{},body:{},get:()=>'Bearer x',...req},res);return {status,data};};
const login=(t,role='Manager')=>{allowed=true;t.mock.method(jwt,'verify',()=>({colid:42,user:'a@x.in'}));t.mock.method(User,'findOne',()=>chain({_id:A,role,colid:42,email:'a@x.in'}));t.mock.method(Token,'distinct',async()=>[]);t.mock.method(Token,'find',()=>chain([]));};
test('needs a staff login with access to the page',async t=>{
 login(t,'Student');assert.equal((await run('get','/list')).status,403);t.mock.restoreAll();
 login(t);allowed=false;assert.equal((await run('get','/list')).status,403);t.mock.restoreAll();
 t.mock.method(jwt,'verify',()=>{throw Error('bad');});assert.equal((await run('get','/list')).status,401);
});
test('list is limited to the signed-in institution and to walk-in leads, and checks its filters',async t=>{
 login(t);const find=t.mock.method(Lead,'find',()=>chain([]));t.mock.method(Lead,'countDocuments',async()=>0);
 assert.equal((await run('get','/list',{query:{colid:'99',view:'unassigned',search:'98(',from:'2026-12-01',to:'2026-12-02'}})).status,200);
 const q=find.mock.calls[0].arguments[0];assert.equal(q.colid,42);assert.equal(q.campuswalkin,true);
 const dates=q.$and.find(x=>x.dateadded).dateadded;assert.equal(dates.$gte.toISOString(),'2026-11-30T18:30:00.000Z');assert.equal(dates.$lt.toISOString(),'2026-12-02T18:30:00.000Z');
 for(const query of [{from:'2026-12-03',to:'2026-12-01'},{from:'2026-02-31'},{view:'nope'}])assert.equal((await run('get','/list',{query})).status,400);
});
test('adding marks the lead as a walk-in; an existing lead is offered instead of duplicated',async t=>{
 login(t);t.mock.method(Program,'findOne',()=>chain({program:'BBA',programcode:'BBA',year:'2026-27'}));
 const save=t.mock.method(leads,'saveLead',async()=>({_id:A,name:'Asha'})),update=t.mock.method(Lead,'updateOne',async()=>({}));
 const body={name:'Asha',email:'asha@x.in',phone:'9876543210',programcode:'BBA',colid:99,admitted:'Yes'};
 assert.equal((await run('post','/save',{body})).status,200);
 const [sent,colid]=save.mock.calls[0].arguments;assert.equal(colid,42);assert.equal(sent.admitted,undefined);assert.equal(sent.user,'a@x.in');assert.deepEqual(update.mock.calls[0].arguments,[{_id:A,colid:42},{$set:{campuswalkin:true}}]);
 save.mock.mockImplementation(async()=>{throw Object.assign(Error('Duplicate'),{status:409});});t.mock.method(Lead,'find',()=>chain([{_id:B,name:'Asha R',campuswalkin:false}]));
 const again=await run('post','/save',{body});assert.equal(again.status,409);assert.equal(again.data.existing.id,B);assert.equal(again.data.existing.walkin,false);
 assert.match((await run('post','/save',{body:{...body,name:''}})).data.message,/name/);
});
test('upload reports each bad row and keeps the good ones',async t=>{
 login(t);t.mock.method(Program,'findOne',()=>chain({program:'BBA',programcode:'BBA',year:'2026-27'}));t.mock.method(Lead,'updateOne',async()=>({}));
 t.mock.method(leads,'saveLead',async b=>{if(b.email==='dup@x.in')throw Object.assign(Error('Duplicate'),{status:409});return {_id:A,name:b.name};});
 const row={name:'A',email:'a@x.in',phone:'9876543210',programcode:'BBA'};
 const {data}=await run('post','/upload',{body:{rows:[{row:2,...row},{row:3,...row,email:'dup@x.in'},{row:4,...row,programcode:''}]}});assert.equal(data.saved,1);assert.deepEqual(data.errors.map(e=>e.row),[3,4]);
 assert.equal((await run('post','/upload',{body:{rows:[]}})).status,400);
});
test('bulk changes refuse other leads and other fields; delete keeps admitted, applied and queued leads',async t=>{
 login(t);const rows=[{_id:A,name:'One'},{_id:B,name:'Two',admitted:'Yes'},{_id:C,name:'Three'}];let found=rows;t.mock.method(Lead,'find',q=>{assert.equal(q.colid,42);assert.equal(q.campuswalkin,true);return chain(found);});
 assert.equal((await run('post','/update',{body:{ids:[A,B,C],field:'admitted',value:'Yes'}})).status,400);found=[rows[0]];
 assert.equal((await run('post','/update',{body:{ids:[A,B],field:'active',value:'No'}})).status,409);assert.equal((await run('post','/delete',{body:{ids:[{$ne:null}]}})).status,400);found=rows;
 t.mock.method(Application,'distinct',async()=>[C]);const del=t.mock.method(Lead,'deleteMany',async()=>({deletedCount:1}));
 const {data}=await run('post','/delete',{body:{ids:[A,B,C]}});assert.equal(data.deleted,1);assert.deepEqual(data.kept.map(k=>k.name),['Two','Three']);assert.deepEqual(del.mock.calls[0].arguments[0]._id,{$in:[A]});
});
test('a follow-up is saved only on a walk-in lead of this institution and not for a past date',async t=>{
 login(t);const save=t.mock.method(leads,'saveInteraction',async()=>({}));
 assert.equal((await run('post','/interaction',{body:{leadid:A,details:'x',nextfollowupdate:'2020-01-01'}})).status,400);
 assert.equal((await run('post','/interaction',{body:{leadid:A,details:'x',colid:9}})).status,200);assert.equal(save.mock.calls[0].arguments[1],42);assert.deepEqual(save.mock.calls[0].arguments[2],{campuswalkin:true});
});

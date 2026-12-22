const test=require('node:test'),assert=require('node:assert/strict'),jwt=require('jsonwebtoken'),mongoose=require('mongoose');
const User=require('../Models/user'),Menu=require('../Models/menuaccessds'),Level=require('../Models/crm2campusqueuelevel'),{Lead}=require('../Models/crm2ds'),{Counter,Booking,Token}=require('../Models/crm2campusqueue');
const router=require('../controllers/crm2campusqueue'),forms=require('../controllers/crm2PublicLeadForms'),additional=require('../services/additionalAccess');
const me='222222222222222222222222',L1='111111111111111111111111',L2='333333333333333333333333';
const chain=v=>({select(){return this;},sort(){return this;},limit(){return this;},lean:async()=>v});
const run=async(r,method,path,req)=>{let status=200,data;const res={set(){return res;},status(c){status=c;return res;},sendStatus(c){status=c;return res;},json(d){data=d;}};await r.stack.find(l=>l.route?.path===path&&l.route.methods[method]).route.stack.at(-1).handle({query:{},body:{},params:{},path,get:()=>'Bearer x',...req},res);return {status,data};};
function mocks(t,role){
 const seen=[];const scoped=(name,v)=>q=>{seen.push([name,q]);return chain(v);};
 t.mock.method(jwt,'verify',()=>({colid:42,user:'a@x.in'}));t.mock.method(User,'findOne',()=>chain({_id:me,role,colid:42}));
 t.mock.method(Level,'find',scoped('level',[{_id:L1,programcode:'BBA',active:'Yes',campuscounselorid:me},{_id:L2,programcode:'BBA',active:'Yes',campuscounselorid:null},{_id:'x',programcode:'OLD',active:'No'}]));
 t.mock.method(Counter,'find',scoped('counter',[{levelid:L1,active:'Yes'},{levelid:L2,active:'No'}]));t.mock.method(Booking,'find',scoped('booking',[{levelid:L1}]));
 t.mock.method(Token,'find',scoped('token',[{_id:'t',lead:'Asha'}]));t.mock.method(Token,'aggregate',async p=>{seen.push(['tokens',p[0].$match]);return [{_id:{programcode:'BBA',levelid:L1,status:'Waiting'},program:'BBA',n:2},{_id:{programcode:'BBA',levelid:L2,status:'Waiting'},program:'BBA',n:4},{_id:{programcode:'BBA',levelid:L1,status:'Serving',claimedby:me},program:'BBA',n:1}];});
 t.mock.method(mongoose.model('crm2publicleadform'),'find',scoped('form',[{active:true},{active:false}]));t.mock.method(Lead,'countDocuments',async q=>{seen.push(['lead',q]);return q.dateadded?1:7;});
 return seen;
}
test('dashboard counts are right, for the chosen day, and only for the signed-in institution',async t=>{
 const seen=mocks(t,'All'),{status,data}=await run(router,'get','/dashboard',{query:{day:'2026-12-01',colid:'99'}});
 assert.equal(status,200);assert(seen.every(([,q])=>q.colid===42));assert.equal(seen.find(s=>s[0]==='tokens')[1].day,'2026-12-01');
 assert.deepEqual([data.queue.issued,data.queue.Waiting,data.queue.Serving,data.queue.Completed],[7,6,1,0]);
 assert.deepEqual(data.levels,{active:2,inactive:1,programs:1,unassigned:1});assert.deepEqual(data.counters,{active:1,inactive:1,levelsWithout:1});assert.deepEqual(data.bookings,{booked:1,notBooked:1});
 assert.deepEqual(data.forms,{active:1,inactive:1});assert.equal('walkins' in data,false);assert(!seen.some(x=>x[0]==='lead'));assert.equal(data.tokens.length,1);
 assert.equal((await run(router,'get','/dashboard',{query:{day:'2026-13-01'}})).status,400);
});
test('a role sees only the figures of pages it may open; students are refused',async t=>{
 const seen=mocks(t,'Reception');t.mock.method(Menu,'find',q=>{assert.equal(q.colid,42);assert.equal(q.role,'Reception');return chain([{path:'/crm2-campus-visit-form'}]);});t.mock.method(additional,'hasPage',async()=>false);
 const {data}=await run(router,'get','/dashboard',{});
 assert.equal(data.access.forms,true);assert.equal(data.access.tokens,false);for(const k of ['queue','levels','counters','bookings','tokens'])assert.equal(data[k],null,k);
 assert(!seen.some(s=>['token','lead','counter','booking'].includes(s[0])));
 t.mock.method(User,'findOne',()=>chain({_id:me,role:'Student'}));assert.equal((await run(router,'get','/dashboard',{})).status,403);
});
test('two campus visit forms cannot have the same title',async t=>{
 mocks(t,'All');let q;t.mock.method(require('../Models/crm2ds').masterModels.source,'exists',async()=>true);t.mock.method(require('../Models/crm2ds').masterModels.utmsource,'exists',async()=>true);
 t.mock.method(mongoose.model('crm2publicleadform'),'exists',async x=>{q=x;return {_id:'f'};});
 const r=await run(forms,'post','/save',{body:{campus:true,title:'Open (day)',source:'s',utmsource:'u',fields:[]}});
 assert.equal(r.status,400);assert.match(r.data.message,/already exists/);assert.equal(q.colid,42);assert(q.title.test('open (DAY)'));
});
test('my counters returns only the signed-in counsellor levels, bookings and tokens',async t=>{
 const seen=mocks(t,'Counsellor');
 t.mock.method(Level,'find',q=>{seen.push(['level',q]);return chain([{_id:L1,program:'BBA',level:1}]);});
 t.mock.method(Counter,'find',q=>{seen.push(['counter',q]);return chain([{_id:'c1',levelid:L1,number:'A1',active:'No'},{_id:'c2',levelid:L1,number:'A2',active:'Yes'}]);});
 t.mock.method(Booking,'find',q=>{seen.push(['booking',q]);return chain([{levelid:L1,counterid:'c1'}]);});
 t.mock.method(Token,'find',q=>{seen.push(['token',q]);return chain([{levelid:L1,status:'Waiting'},{levelid:L1,status:'Serving',claimedby:me},{levelid:L1,status:'Serving',claimedby:'other'}]);});
 const {status,data}=await run(router,'get','/my-counters',{query:{day:'2026-12-25',colid:'99'}});
 assert.equal(status,200);assert(seen.every(([,q])=>q.colid===42));assert.equal(seen[0][1].campuscounselorid,me);assert.equal(seen[0][1].active,'Yes');assert.equal(seen.find(s=>s[0]==='booking')[1].userid,me);
 const [row]=data.data;assert.deepEqual(row.counters.map(c=>c._id),['c2']);assert.equal(row.booked.number,'A1');assert.equal(row.booked.active,'No');assert.deepEqual([row.waiting,row.serving],[1,1]);
 t.mock.method(Level,'find',()=>chain([]));assert.deepEqual((await run(router,'get','/my-counters',{})).data.data,[]);
});
test('counter admin also lists the active levels nobody has booked',async t=>{
 const seen=mocks(t,'All'),users=User.findOne;t.mock.method(User,'findOne',users);t.mock.method(User,'find',q=>{seen.push(['user',q]);return chain([{_id:me,name:'Ann',email:'ann@x'}]);});
 t.mock.method(Booking,'find',q=>{seen.push(['booking',q]);return chain([{_id:'b',levelid:L1,counterid:'c1',userid:me}]);});t.mock.method(Counter,'find',q=>{seen.push(['counter',q]);return chain([{_id:'c1',number:'A1'}]);});
 t.mock.method(Level,'find',q=>{seen.push(['level',q]);const all=[{_id:L1,program:'BBA',level:1},{_id:L2,program:'BBA',level:2,campuscounselor:'Raj',campuscounseloremail:'raj@x'}];return chain(q.active?all:all.slice(0,1));});
 const {status,data}=await run(router,'get','/counter-admin',{query:{day:'2026-12-25',colid:'99'}});
 assert.equal(status,200);assert(seen.every(([,q])=>q.colid===42));assert.deepEqual([data.data.length,data.data[0].counter,data.data[0].user],[1,'A1','Ann']);
 assert.deepEqual(data.missing,[{_id:L2,program:'BBA',level:2,user:'Raj',email:'raj@x'}]);
});

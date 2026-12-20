const test=require('node:test'),assert=require('node:assert/strict');
process.env.JWT_SECRET=process.env.JWT_SECRET||'test-secret';
const jwt=require('jsonwebtoken');
const router=require('./crm2admindashboard'),User=require('../Models/user'),{Lead}=require('../Models/crm2ds');
const Menu=require('../Models/menuaccessds'),Excl=require('../Models/userPageExclusion'),extra=require('../services/additionalAccess');
const {Assignment}=require('../Models/crm2programds'),Application=require('../Models/admissionapplicationdynamic'),Program=require('../Models/mprograms');
const chain=v=>({sort(){return this;},select(){return this;},limit(){return this;},lean:async()=>v});
const saved=[];const stub=(o,k,f)=>{saved.push([o,k,o[k]]);o[k]=f;};
test.afterEach(()=>{while(saved.length){const [o,k,f]=saved.pop();o[k]=f;}});
const handler=(method,path)=>router.stack.find(l=>l.route?.path===path&&l.route.methods[method]).route.stack[0].handle;
const ID='65a1b2c3d4e5f60718293a4b',OTHER='65a1b2c3d4e5f60718293a4c';
// pages: the paths this user has in Menu access
const call=async(method,path,{params={},query={},pages=['/crm2-counselor-dashboard-2'],role='Counselor'}={})=>{
  const token=jwt.sign({colid:30,user:'Riya@X.in'},process.env.JWT_SECRET);
  stub(User,'findOne',q=>chain(q.colid===30?{_id:'u1',colid:30,role,email:'riya@x.in'}:null));
  stub(Menu,'exists',async q=>q.colid===30&&pages.includes(q.path));
  stub(Excl,'exists',async()=>null);stub(extra,'hasPage',async()=>false);
  const res={code:200,headers:{},status(c){this.code=c;return this;},set(k,v){this.headers[k]=v;return this;},json(d){this.data=d;return this;}};
  await handler(method,path)({params,query:{token,leadmode:'my',...query},body:{token,leadmode:'my'},get:()=>''},res);
  return res;
};
const mine=q=>q.counselloremail instanceof RegExp&&q.counselloremail.test('RIYA@x.in')&&!q.counselloremail.test('priya@x.in');

test('counselor dashboard returns only the counselor\'s own leads, assignments and applications',async()=>{
  let leadQ,appQ;
  stub(Assignment,'find',()=>chain([{leadid:ID,programcode:'BBA'},{leadid:OTHER,programcode:'BBA'}]));
  stub(Lead,'find',q=>{leadQ=q;return chain([{_id:ID,name:'Asha',email:'asha@x.in',academicyear:'2026-27',counselloremail:'riya@x.in',programsinterested:[]}]);});
  stub(Application,'find',q=>{appQ=q;return chain([]);});
  stub(Program,'find',()=>chain([]));
  const Capacity=require('mongoose').models.crm2seatcapacity;stub(Capacity,'find',()=>chain([]));
  const r=await call('get','/dashboard2',{query:{academicyear:'2026-27'}});
  assert.equal(r.code,200,JSON.stringify(r.data));
  assert.ok(mine(leadQ),'lead query is limited to the counselor');
  assert.equal(leadQ.colid,30);
  assert.deepEqual(appQ.$or[0],{crmleadid:{$in:[ID]}});
  assert.ok(appQ.$or[1].email.$in[0].test('ASHA@x.in'));
  assert.equal(r.data.mode,'my');
  assert.deepEqual(r.data.leads.map(l=>l.name),['Asha']);
});

test('counselor search, lead details and passwords only reach their own leads',async()=>{
  let q1;stub(Lead,'find',q=>{q1=q;return chain([]);});
  await call('get','/dashboard2/search',{query:{q:'asha'}});
  assert.ok(mine(q1));
  saved.length=0;
  let q2;stub(Lead,'findOne',q=>{q2=q;return chain(null);});
  let r=await call('get','/dashboard2/lead/:id',{params:{id:OTHER}});
  assert.ok(mine(q2));assert.equal(r.code,400);assert.match(r.data.message,/assigned to you/);
  saved.length=0;
  stub(Lead,'findOne',q=>chain(mine(q)?{_id:ID,email:'asha@x.in',password:'Secret1'}:null));
  r=await call('post','/dashboard2/lead/:id/credentials',{params:{id:ID}});
  assert.equal(r.data.password,'Secret1');
});

test('counselor mode needs CRM 2 Counselor Dashboard 2 access, not the admin dashboard',async()=>{
  stub(Lead,'find',()=>chain([]));
  let r=await call('get','/dashboard2/search',{query:{q:'as'},pages:['/crm2-admin-dashboard-2']});
  assert.equal(r.code,400);assert.match(r.data.message,/Counselor Dashboard 2/);
  r=await call('get','/dashboard2/search',{query:{q:'as'},pages:[],role:'Sysadmin'});
  assert.equal(r.code,200);
});

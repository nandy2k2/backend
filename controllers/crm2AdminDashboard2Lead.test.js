const test=require('node:test'),assert=require('node:assert/strict');
process.env.JWT_SECRET=process.env.JWT_SECRET||'test-secret';
const jwt=require('jsonwebtoken');
const router=require('./crm2admindashboard'),User=require('../Models/user'),{Lead}=require('../Models/crm2ds');
const Menu=require('../Models/menuaccessds'),Excl=require('../Models/userPageExclusion'),extra=require('../services/additionalAccess');
const chain=v=>({sort(){return this;},select(){return this;},limit(){return this;},lean:async()=>v});
const saved=[];const stub=(o,k,f)=>{saved.push([o,k,o[k]]);o[k]=f;};
test.afterEach(()=>{while(saved.length){const [o,k,f]=saved.pop();o[k]=f;}});
const handler=(method,path)=>router.stack.find(l=>l.route?.path===path&&l.route.methods[method]).route.stack[0].handle;
const call=async(method,path,{params={},query={},role='Admin',allowed=true}={})=>{
  const token=jwt.sign({colid:30,user:'boss@x'},process.env.JWT_SECRET);
  stub(User,'findOne',q=>chain(q.colid===30?{_id:'u1',colid:30,role,email:'boss@x'}:null));
  stub(Menu,'exists',async q=>allowed&&q.path==='/crm2-admin-dashboard-2'&&q.colid===30);
  stub(Excl,'exists',async()=>null);stub(extra,'hasPage',async()=>false);
  const res={code:200,headers:{},status(c){this.code=c;return this;},set(k,v){this.headers[k]=v;return this;},json(d){this.data=d;return this;}};
  await handler(method,path)({params,query:{token,...query},body:{token},get:()=>''},res);
  return res;
};
const ID='65a1b2c3d4e5f60718293a4b';

test('lead details hide the password value and secrets, and are colid scoped',async()=>{
  let asked;stub(Lead,'findOne',q=>{asked=q;return chain({_id:ID,colid:30,name:'Asha',email:'asha@x',password:'Secret1',emailkey:'asha@x',authenticatorsecret:'zz'});});
  for(const M of [require('../Models/crm2programds').Assignment,require('../Models/admissionapplicationdynamic'),...Object.values(require('../Models/crm2leadrecordsds'))])stub(M,'find',()=>chain([]));
  const r=await call('get','/dashboard2/lead/:id',{params:{id:ID}});
  assert.equal(r.code,200,JSON.stringify(r.data));
  assert.deepEqual(asked,{_id:ID,colid:30});
  assert.equal(r.data.lead.username,'asha@x');assert.equal(r.data.lead.password,'Set');
  assert.equal(r.data.lead.emailkey,undefined);assert.equal(r.data.lead.authenticatorsecret,undefined);
});

test('credentials are revealed only for plain stored passwords and never for encrypted ones',async()=>{
  stub(Lead,'findOne',()=>chain({_id:ID,email:'asha@x',password:'Secret1'}));
  let r=await call('post','/dashboard2/lead/:id/credentials',{params:{id:ID}});
  assert.deepEqual(r.data,{username:'asha@x',state:'Set',password:'Secret1'});assert.equal(r.headers['Cache-Control'],'no-store');
  saved.length=0;
  stub(Lead,'findOne',()=>chain({_id:ID,email:'asha@x',password:'scrypt:aa:bb'}));
  r=await call('post','/dashboard2/lead/:id/credentials',{params:{id:ID}});
  assert.equal(r.data.state,'Encrypted');assert.equal(r.data.password,null);
});

test('every dashboard 2 call needs page access; All and Sysadmin always have it',async()=>{
  stub(Lead,'find',()=>chain([{_id:ID,name:'Asha'}]));
  let r=await call('get','/dashboard2/search',{query:{q:'as'},allowed:false});
  assert.equal(r.code,400);assert.match(r.data.message,/do not have access/);
  r=await call('get','/dashboard2/search',{query:{q:'as'},allowed:false,role:'Sysadmin'});
  assert.equal(r.code,200);assert.equal(r.data.data[0].name,'Asha');
  r=await call('post','/dashboard2/lead/:id/credentials',{params:{id:ID},allowed:false});
  assert.equal(r.code,400);
});

test('quick search matches name, email or phone in this institution only',async()=>{
  let asked;stub(Lead,'find',q=>{asked=q;return chain([]);});
  await call('get','/dashboard2/search',{query:{q:'98765 43'}});
  assert.equal(asked.colid,30);
  assert.ok(asked.$or.some(c=>c.phone&&c.phone.test('+91-98765-43210')));
  assert.ok(asked.$or.some(c=>c.name));
  const r=await call('get','/dashboard2/search',{query:{q:'a'}});assert.deepEqual(r.data,{data:[]});
});

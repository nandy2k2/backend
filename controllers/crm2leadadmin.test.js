const test=require('node:test'),assert=require('node:assert/strict');
process.env.JWT_SECRET=process.env.JWT_SECRET||'test-secret';
const jwt=require('jsonwebtoken');
const {router,publicRouter}=require('./crm2leadadminctlrds');
const User=require('../Models/user'),{Lead}=require('../Models/crm2ds'),Application=require('../Models/admissionapplicationdynamic');
const Payment=require('../Models/crm2leadpaymentds'),Config=require('../Models/cashfreeconfigds'),Log=require('../Models/cashfreepaymentlogds'),Ins=require('../Models/insdetails');
const Menu=require('../Models/menuaccessds'),Excl=require('../Models/userPageExclusion'),extra=require('../services/additionalAccess');
const vault=require('../services/crm2PasswordVault'),{verify}=require('../services/crm2LeadPortalAuth');
const chain=v=>({sort(){return this;},select(){return this;},limit(){return this;},lean:async()=>v,catch(){return this;},then:(f,r)=>Promise.resolve(v).then(f,r)});
const saved=[];const stub=(o,k,f)=>{saved.push([o,k,o[k]]);o[k]=f;};
test.afterEach(()=>{while(saved.length){const [o,k,f]=saved.pop();o[k]=f;}});
const ID='65a1b2c3d4e5f60718293a4b',APP='65a1b2c3d4e5f60718293a4c',PID='65a1b2c3d4e5f60718293a4d',TOKEN='a'.repeat(64);
const handle=(r,method,path)=>r.stack.find(l=>l.route?.path===path&&l.route.methods[method]).route.stack[0].handle;
const response=()=>({code:200,headers:{},status(c){this.code=c;return this;},set(k,v){this.headers[k]=v;return this;},json(d){this.data=d;return this;}});
function staff({allowed=true,role='Admin'}={}){
  stub(User,'findOne',()=>chain({_id:'u1',colid:30,role,email:'boss@x'}));
  stub(Menu,'exists',async q=>allowed&&q.path==='/crm2-lead-edit-2');stub(Excl,'exists',async()=>null);stub(extra,'hasPage',async()=>false);
}
const call=async(method,path,{params={},body={}}={})=>{const res=response();await handle(router,method,path)({params,query:{},body:{token:jwt.sign({colid:30,user:'boss@x'},process.env.JWT_SECRET),...body},get:()=>''},res);return res;};
const pcall=async(method,path,body={})=>{const res=response();await handle(publicRouter,method,path)({params:{token:TOKEN},query:{},body,get:()=>''},res);return res;};
let lead;const leadStub=()=>{lead={_id:ID,colid:30,name:'Asha Rao',email:'asha@x.com',phone:'+91 98765 43210',academicyear:'2025-26'};stub(Lead,'findOne',()=>chain(lead));};
const apps=()=>stub(Application,'find',()=>chain([{_id:APP,programapplied:'MBA',programcode:'MBA',academicyear:'2025-26'}]));

test('the password vault round-trips and reveal reports what staff can see',()=>{
  const sealed=vault.seal('Pa55-word!');
  assert.notEqual(sealed,'Pa55-word!');assert.equal(vault.open(sealed),'Pa55-word!');assert.equal(vault.open(sealed.replace(/.$/,c=>c==='0'?'1':'0')),null);
  assert.deepEqual(vault.reveal({password:'plain1'}),{state:'Set',password:'plain1'});
  assert.deepEqual(vault.reveal({password:'scrypt:aa:bb'}),{state:'Encrypted',password:null});
  assert.deepEqual(vault.reveal({password:'scrypt:aa:bb',passwordvault:sealed}),{state:'Set',password:'Pa55-word!'});
  assert.deepEqual(vault.reveal({}),{state:'Not set',password:null});
});

test('setting login stores a working hash plus a viewable copy, and usernames must be unique',async()=>{
  staff();leadStub();let update;
  stub(Lead,'exists',async q=>q.$or[0].usernamekey==='taken.user');
  stub(Lead,'updateOne',async(q,u)=>{update=u;Object.assign(lead,u.$set);});
  let r=await call('post','/lead/:id/login',{params:{id:ID},body:{username:'Asha.Rao',password:'Str0ng-pass'}});
  assert.equal(r.code,200,JSON.stringify(r.data));
  assert.equal(update.$set.username,'asha.rao');assert.equal(update.$set.usernamekey,'asha.rao');
  assert.ok(await verify('Str0ng-pass',update.$set.password));assert.equal(vault.open(update.$set.passwordvault),'Str0ng-pass');
  assert.equal(r.data.password,'Set');
  r=await call('post','/lead/:id/login',{params:{id:ID},body:{username:'taken.user'}});assert.equal(r.code,409);
  r=await call('post','/lead/:id/login',{params:{id:ID},body:{password:'short'}});assert.equal(r.code,400);
  r=await call('post','/lead/:id/login',{params:{id:ID},body:{username:'asha@x.com'}});assert.deepEqual(update.$unset,{username:'',usernamekey:''});
});

test('without page access a counselor manages only leads assigned to them',async()=>{
  staff({allowed:false});let asked,assigned=false;
  stub(Lead,'findOne',q=>{asked=q;return chain(assigned&&q.counselloremail?{_id:ID,colid:30,email:'a@x',password:'plainpw'}:null);});
  let r=await call('post','/lead/:id/credentials',{params:{id:ID}});
  assert.equal(r.code,403);assert.match(r.data.message,/assigned to you/);assert.ok(asked.counselloremail.test('Boss@X'));assert.equal(asked.colid,30);
  assigned=true;
  r=await call('post','/lead/:id/credentials',{params:{id:ID}});
  assert.equal(r.code,200);assert.equal(r.data.password,'plainpw');
  stub(Payment,'findOne',()=>chain({_id:PID,colid:30,leadid:'other'}));stub(Lead,'exists',async()=>null);
  r=await call('post','/payments/:pid/cancel',{params:{pid:PID}});assert.equal(r.code,403);
});

test('a manual payment is recorded as paid with a receipt and added to the linked application',async()=>{
  staff();leadStub();apps();let created,appUpdate;
  stub(Payment,'create',async d=>{created={...d,_id:PID};return {toObject:()=>created};});
  stub(Payment,'findOneAndUpdate',(q,u)=>chain(q.status==='Pending'?{...created,...u.$set}:null));
  stub(Application,'updateOne',async(q,u)=>{appUpdate={q,u};});
  let r=await call('post','/lead/:id/payments/manual',{params:{id:ID},body:{amount:'1500',method:'UPI',reference:'UTR123',purpose:'Application fee',applicationid:APP}});
  assert.equal(r.code,200,JSON.stringify(r.data));
  assert.equal(r.data.data.status,'Paid');assert.match(r.data.data.receiptno,/^LP-\d{8}-[A-F0-9]{6}$/);
  assert.equal(created.colid,30);assert.equal(created.program,'MBA');assert.equal(created.amount,1500);
  assert.deepEqual(appUpdate.u.$inc,{paidamount:1500});assert.equal(appUpdate.u.$set.paymentstatus,'Paid');assert.equal(appUpdate.q.colid,30);
  r=await call('post','/lead/:id/payments/manual',{params:{id:ID},body:{amount:'100',method:'Cheque',purpose:'Fee'}});assert.match(r.data.message,/reference/);
  r=await call('post','/lead/:id/payments/manual',{params:{id:ID},body:{amount:'100',method:'Cash',purpose:'Fee',applicationid:'65a1b2c3d4e5f60718293a99'}});assert.match(r.data.message,/application of this lead/);
});

test('payment links need an active gateway, expire, and are created pending with a secret token',async()=>{
  staff();leadStub();apps();
  let config=null;stub(Config,'findOne',()=>chain(config));
  let r=await call('post','/lead/:id/payments/link',{params:{id:ID},body:{amount:500,purpose:'Registration'}});
  assert.match(r.data.message,/not set up/);
  config={_id:'c1',environment:'sandbox'};let created;
  stub(Payment,'create',async d=>{created=d;return {toObject:()=>d};});
  r=await call('post','/lead/:id/payments/link',{params:{id:ID},body:{amount:500,purpose:'Registration',validdays:3}});
  assert.equal(r.code,200,JSON.stringify(r.data));
  assert.match(created.token,/^[a-f0-9]{64}$/);assert.equal(created.status,'Pending');assert.equal(created.mode,'Online');
  assert.ok(Math.abs(created.expiresAt-Date.now()-3*86400000)<5000);
});

test('the lead pays from the public link once; the payment and application are updated a single time',async()=>{
  let payment={_id:PID,colid:30,leadid:ID,lead:'Asha Rao',leademail:'asha@x.com',leadphone:'+91 98765 43210',purpose:'Application fee',amount:1500,mode:'Online',status:'Pending',token:TOKEN,configid:'c1',applicationid:APP,expiresAt:new Date(Date.now()+86400000)};
  stub(Payment,'findOne',()=>chain(payment));stub(Ins,'findOne',()=>chain({institutionname:'Inst'}));
  stub(Config,'findOne',()=>chain({_id:'c1',environment:'sandbox',appid:'a',secretkey:'s'}));
  stub(Payment,'updateOne',async(q,u)=>{if(u.$set.orderid)payment={...payment,orderid:u.$set.orderid};});
  stub(Log,'create',async()=>{});stub(Log,'updateOne',async()=>{});
  const calls=[];let paid=false;
  stub(global,'fetch',async(url,o)=>{calls.push({url,body:o.body&&JSON.parse(o.body)});return {ok:true,json:async()=>o.body?{payment_session_id:'sess1',cf_order_id:9}:{order_id:payment.orderid,order_amount:1500,order_currency:'INR',order_status:paid?'PAID':'ACTIVE',cf_order_id:9}};});
  let r=await pcall('get','/:token');
  assert.deepEqual([r.data.data.institution,r.data.data.amount,r.data.data.status],['Inst',1500,'Pending']);
  assert.equal(r.data.data.leademail,undefined);
  r=await pcall('post','/:token/start',{origin:'https://erp.example.edu/anything'});
  assert.equal(r.data.sessionid,'sess1',JSON.stringify(r.data));
  assert.equal(calls[0].body.customer_details.customer_phone,'9876543210');
  assert.equal(calls[0].body.order_meta.return_url,`https://erp.example.edu/crm2-lead-pay?token=${TOKEN}`);
  let appIncs=0;stub(Application,'updateOne',async()=>{appIncs++;});
  stub(Payment,'findOneAndUpdate',(q,u)=>{if(payment.status!=='Pending')return chain(null);payment={...payment,...u.$set};return chain(payment);});
  stub(Payment,'findById',()=>chain(payment));
  r=await pcall('post','/:token/verify');assert.equal(r.data.data.status,'Pending');
  paid=true;r=await pcall('post','/:token/verify');assert.equal(r.data.data.status,'Paid');assert.ok(r.data.data.receiptno);
  r=await pcall('post','/:token/verify');assert.equal(r.data.data.status,'Paid');
  assert.equal(appIncs,1);
});

test('expired links cannot be paid and bad tokens are refused',async()=>{
  stub(Payment,'findOne',()=>chain({_id:PID,colid:30,status:'Pending',mode:'Online',amount:10,purpose:'x',expiresAt:new Date(Date.now()-1000)}));
  stub(Payment,'updateOne',async()=>{});stub(Ins,'findOne',()=>chain(null));
  let r=await pcall('post','/:token/start',{origin:'https://a.b'});assert.equal(r.data.data.status,'Expired');
  const res=response();await handle(publicRouter,'get','/:token')({params:{token:'nothex'},query:{},body:{}},res);assert.equal(res.code,400);
});

test('a program fee payment is posted to the student ledger exactly once when it becomes paid',async()=>{
  const {markPaid}=require('./crm2leadadminctlrds');const Ledger=require('../Models/ledgerstud');
  let payment={_id:PID,colid:30,leadid:ID,lead:'Asha Rao',leademail:'asha@x.com',leadphone:'9876543210',academicyear:'2025-26',program:'MBA',programcode:'MBA',mode:'Online',status:'Pending',amount:1500,
    items:[{feeid:'f1',semester:'1',feegroup:'Tuition',feeitem:'Tuition fee',amount:1500}]};
  const inserted=[];const updates=[];
  stub(Payment,'findOneAndUpdate',(q,u)=>{if(payment.status!=='Pending')return chain(null);payment={...payment,...u.$set};return chain(payment);});
  stub(Payment,'findById',()=>chain(payment));stub(Payment,'updateOne',async(q,u)=>updates.push(u));
  stub(Ledger,'insertMany',async rows=>{inserted.push(...rows);return rows;});
  const done=await markPaid(payment,{gatewayref:'CF9'});
  assert.equal(done.status,'Paid');assert.equal(inserted.length,1);assert.equal(inserted[0].user,'asha@x.com');assert.equal(inserted[0].paid,1500);assert.ok(updates.some(u=>u.$set?.ledgerposted));
  await markPaid(payment,{gatewayref:'CF9'});
  assert.equal(inserted.length,1);
});

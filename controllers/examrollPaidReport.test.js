const test=require('node:test');
const assert=require('node:assert/strict');
const router=require('./examrollPaidReport');
const Roll=require('../Models/conductexamrollds');
const Log=require('../Models/bulkemaillogds');
const campaign=require('./crm2campaignctlrds');
const jwt=require('jsonwebtoken');
const session=require('../services/linkedInstitutionSession');
const handle=path=>router.stack.find(r=>r.route?.path===path).route.stack[0].handle;
const response=()=>({status(code){this.code=code;return this;},sendStatus(code){this.code=code;return this;},json(data){this.data=data;}});
test('report queries verified institution and never caps matching rows',async()=>{
  const original=Roll.find;let selected;
  Roll.find=query=>{assert.equal(query.colid,30);return {select(value){selected=value;return this;},sort(){return this;},lean:async()=>Array.from({length:601},(_,i)=>({_id:String(i),coursecode:'C',paymentstatus:i%2?'Unpaid':'Paid'}))};};
  try{const res=response();await handle('/load')({actor:{colid:30},body:{colid:999,filters:[]}},res);assert.equal(res.data.rows.length,601);assert.equal(res.data.groups[0].total,601);assert.ok(!selected.includes('password'));}finally{Roll.find=original;}
});
test('email resolves own examroll recipients, deduplicates and records sent/failed outcomes for both modes',async()=>{
  const originals=[Roll.find,Log.create,campaign.mailTransport];
  const id='507f1f77bcf86cd799439011';let saved=[];const sent=[];
  Roll.find=query=>{assert.equal(query.colid,30);assert.deepEqual(query._id.$in,[id]);return {select(){return this;},lean:async()=>[{_id:id,email:'A@test.edu',student:'A'},{_id:id,email:'a@test.edu',student:'A'},{_id:id,email:'fail@test.edu'},{_id:id,email:'',regno:'S2'}]};};
  Log.create=async data=>({...data,async save(){saved.push(this.status);}});
  campaign.mailTransport=async(scope,body)=>{assert.equal(scope.colid,30);assert.ok(['smtp','legacy'].includes(body.mailType));return {from:'sender@test.edu',transport:{sendMail:async data=>{if(data.to==='fail@test.edu')throw Error('Rejected');sent.push(data);},close(){}}};};
  try{for(const mode of ['smtp','legacy']){const res=response();await handle('/send')({actor:{colid:30,email:'admin@test'},body:{ids:[id],subject:'Reminder',text:'Pay fees',configid:id,mode,colid:999,recipients:[{email:'forged@test.edu'}]}},res);assert.equal(res.data.sent,1);assert.equal(res.data.failed,2);}assert.equal(sent.length,2);assert.deepEqual(saved,['Sent','Failed','Sent','Failed']);}finally{[Roll.find,Log.create,campaign.mailTransport]=originals;}
});
test('student and purpose-bound sessions cannot open report',async()=>{
  const originals=[jwt.verify,session.actor];let next=0;
  try{jwt.verify=()=>({purpose:'public'});let res=response();await router.stack[0].handle({get:()=>''},res,()=>next++);assert.equal(res.code,401);
    jwt.verify=()=>({});session.actor=async()=>({colid:30,role:'Student'});res=response();await router.stack[0].handle({get:()=>''},res,()=>next++);assert.equal(res.code,403);assert.equal(next,0);
  }finally{[jwt.verify,session.actor]=originals;}
});

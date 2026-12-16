const {test}=require('node:test'),assert=require('node:assert/strict'),jwt=require('jsonwebtoken'),mongoose=require('mongoose');
const router=require('./indirectTax'),Record=require('../Models/indirecttaxds'),User=require('../Models/user'),sessions=require('../services/linkedInstitutionSession');
const response=()=>({status(code){this.code=code;return this;},json(value){this.data=value;},sendStatus(code){this.code=code;},set(){}});
const chain=value=>({select(){return this;},lean:async()=>value,session(){return this;},sort(){return this;},then(resolve,reject){return Promise.resolve(value).then(resolve,reject);}});
const handler=path=>router.stack.find(layer=>layer.route?.path===path).route.stack[0].handle;
test('GST guard requires authenticated staff and registered page; linked tenant is derived from token',async()=>{
 const old={verify:jwt.verify,actor:sessions.actor,find:User.findOne};
 try{jwt.verify=()=>({user:'staff@test',colid:30});sessions.actor=async()=>({_id:'id',colid:30,authenticationcolid:30});User.findOne=()=>chain({email:'staff@test',role:'Student'});
  const req={params:{area:'gst',view:'sales'},get:()=>'',body:{colid:999}},res=response();let allowed=false;
  await router.stack[0].handle(req,res,()=>{allowed=true;});assert.equal(res.code,403);assert(!allowed);
  User.findOne=()=>chain({email:'staff@test',role:'Sysadmin'});await router.stack[0].handle(req,res,()=>{allowed=true;});assert(allowed);assert.equal(req.actor.colid,30);
  req.params.view='anything';await router.stack[0].handle(req,res,()=>{});assert.equal(res.code,404);
 }finally{jwt.verify=old.verify;sessions.actor=old.actor;User.findOne=old.find;}
});
test('search rejects spoofed tenant and returns only projected GST data for the authenticated colid',async()=>{
 const old=Record.find;
 try{Record.find=query=>{assert.equal(query.colid,30);return chain([{_id:'record',kind:'books',data:{gstin:'29ABCDE1234F1Z5',period:'2026-12',direction:'Sales',taxable:100,igst:18,tax:18,total:118,doctype:'Invoice'}}]);};
  const req={params:{area:'gst',view:'sales'},actor:{colid:30},body:{colid:999,filters:[{field:'period',values:['2026-12']}]}},res=response();await handler('/:area/:view/search')(req,res);assert.equal(res.data.rows.length,1);assert.equal(res.data.rows[0].tax,18);
  req.body.filters=[{field:'period',values:['2026-11']}];await handler('/:area/:view/search')(req,res);assert.equal(res.data.rows.length,0);
 }finally{Record.find=old;}
});
test('book saves recalculate taxes, serialize on active registration and audit changes transactionally',async()=>{
 const old={init:Record.init,find:Record.findOne,update:Record.findOneAndUpdate,exists:Record.exists,create:Record.create,start:mongoose.startSession};let saved=0;
 try{Record.init=async()=>{};Record.findOne=()=>chain(null);Record.findOneAndUpdate=async query=>{assert.equal(query.colid,30);assert.equal(query.kind,'registration');assert.equal(query['data.active'],'Yes');return {data:{institution:'College'}};};Record.exists=()=>chain(null);mongoose.startSession=async()=>({withTransaction:fn=>fn(),endSession:async()=>{}});Record.create=async records=>{const r=records[0];assert.equal(r.colid,30);assert.equal(r.data.igst,18);assert.equal(r.history[0].actor,'staff@test');assert.equal(r.data.colid,undefined);assert.equal(r.data.institution,'College');saved++;return [{toObject:()=>({...r,_id:'1',revision:0})}];};
  const req={params:{area:'gst',view:'setup-books'},actor:{colid:30,email:'staff@test'},body:{colid:999,data:{gstin:'29ABCDE1234F1Z5',period:'2026-12',docno:'INV-1',docdate:'2026-12-01',doctype:'Invoice',lineid:'1',party:'Customer',direction:'Sales',supply:'B2C',hsn:'9983',taxable:100,rate:18,taxmode:'IGST',igst:999,cess:0,rcm:'No',rcmpaid:'No',itc:'Pending',colid:999}}},res=response();
  await handler('/:area/:view/save')(req,res);assert.equal(saved,1);assert.equal(res.data.row.igst,18);
  req.params.view='sales';await handler('/:area/:view/save')(req,res);assert.equal(res.code,400);assert.equal(saved,1);
 }finally{Record.init=old.init;Record.findOne=old.find;Record.findOneAndUpdate=old.update;Record.exists=old.exists;Record.create=old.create;mongoose.startSession=old.start;}
});
test('moving a book entry to an open period cannot bypass its original filed-period lock',async()=>{
 const old={find:Record.findOne,update:Record.findOneAndUpdate,exists:Record.exists,start:mongoose.startSession,init:Record.init};
 try{
  const data=require('../services/indirectTaxMath').normalize('books',{gstin:'29ABCDE1234F1Z5',period:'2026-12',docno:'INV-1',docdate:'2026-12-01',doctype:'Invoice',lineid:'1',party:'Customer',direction:'Sales',supply:'B2C',hsn:'9983',taxable:100,rate:18,taxmode:'IGST',cess:0,rcm:'No',rcmpaid:'No',itc:'Pending'}),id='012345678901234567890123';
  const record={_id:id,colid:30,data,revision:0,key:require('../services/indirectTaxMath').key('books',data)};
  Record.init=async()=>{};Record.findOne=()=>chain(record);Record.findOneAndUpdate=async()=>({data:{institution:'College'}});Record.exists=query=>{assert.deepEqual(query['data.period'].$in,['2027-01','2026-12']);return chain({_id:'filed'});};mongoose.startSession=async()=>({withTransaction:fn=>fn(),endSession:async()=>{}});
  const req={params:{area:'gst',view:'setup-books'},actor:{colid:30,email:'staff@test'},body:{id,revision:0,data:{...data,period:'2027-01'}}},res=response();await handler('/:area/:view/save')(req,res);assert.equal(res.code,400);assert.match(res.data.message,/filed/);
 }finally{Record.findOne=old.find;Record.findOneAndUpdate=old.update;Record.exists=old.exists;mongoose.startSession=old.start;Record.init=old.init;}
});

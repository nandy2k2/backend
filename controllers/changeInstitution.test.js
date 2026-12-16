const {test}=require('node:test'),assert=require('node:assert/strict'),jwt=require('jsonwebtoken'),mongoose=require('mongoose');
const router=require('./changeInstitution'),User=require('../Models/user'),sessions=require('../services/linkedInstitutionSession');
const response=()=>({status(code){this.code=code;return this;},json(data){this.data=data;return this;}});
test('cross-colid exception requires privileged identity and password; target colid is authenticated',async()=>{
 const old={verify:jwt.verify,actor:sessions.actor,find:User.find};
 try {
  jwt.verify=()=>({user:'admin@test',colid:30});let actor={_id:'admin',role:'Student',colid:30};sessions.actor=async()=>actor;
  const guard=router.stack[0].handle,req={get:()=>'',body:{password:'Pablo1803',email:'target@test',colid:999}},res=response();let allowed=false;
  await guard(req,res,()=>{allowed=true;});assert.equal(res.code,403);assert.equal(allowed,false);
  actor={...actor,role:'Sysadmin'};req.body.password='wrong';await guard(req,res,()=>{allowed=true;});assert.equal(allowed,false);
  req.body.password='Pablo1803';await guard(req,res,()=>{allowed=true;});assert(allowed);
  User.find=query=>{assert.deepEqual(Object.keys(query),['email']);assert(query.email.test('TARGET@test'));assert(!query.email.test('other@test'));return {select:()=>({lean:async()=>[{_id:'target',email:'target@test',colid:45}]})};};
  await router.stack.find(layer=>layer.route?.path==='/search').route.stack[0].handle(req,res);assert.equal(res.data.targetcolid,30);assert.equal(res.data.rows[0].colid,45);
 }finally{jwt.verify=old.verify;sessions.actor=old.actor;User.find=old.find;}
});
test('move changes only colid and creates audit in the same transaction; duplicate target blocks writes',async()=>{
 const Audit=mongoose.models.userinstitutionchangeaudit,old={start:mongoose.startSession,init:Audit.init,create:Audit.create,find:User.findById,exists:User.exists,update:User.updateOne};let updates=0,audits=0,duplicate=false;
 try {
  Audit.init=async()=>{};mongoose.startSession=async()=>({withTransaction:fn=>fn(),endSession:async()=>{}});
  User.findById=()=>({session:()=>({lean:async()=>({_id:'012345678901234567890123',email:'target@test',colid:45})})});
  User.exists=()=>({session:async()=>duplicate});User.updateOne=async(query,update)=>{assert.equal(query.colid,45);assert.deepEqual(update,{$set:{colid:30}});updates++;return {modifiedCount:1};};Audit.create=async rows=>{assert.equal(rows[0].oldcolid,45);assert.equal(rows[0].newcolid,30);audits++;};
  const req={actor:{_id:'admin',email:'admin@test',colid:30},body:{userid:'012345678901234567890123',oldcolid:45,colid:999}},res=response(),handler=router.stack.find(layer=>layer.route?.path==='/move').route.stack[0].handle;
  await handler(req,res);assert.equal(updates,1);assert.equal(audits,1);
  duplicate=true;await handler(req,res);assert.equal(res.code,400);assert.equal(updates,1);
 }finally{mongoose.startSession=old.start;Audit.init=old.init;Audit.create=old.create;User.findById=old.find;User.exists=old.exists;User.updateOne=old.update;}
});

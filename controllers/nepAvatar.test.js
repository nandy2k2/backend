const {test}=require('node:test'),assert=require('node:assert/strict');
const jwt=require('jsonwebtoken'),sessions=require('../services/linkedInstitutionSession'),User=require('../Models/user'),Exclusion=require('../Models/userPageExclusion');
const router=require('./nepAvatar'),middleware=router.stack[0].handle;
test('authorization rejects anonymous and students, and derives tenant and owner from verified session',async()=>{
 const original={verify:jwt.verify,actor:sessions.actor,find:User.findOne,exists:Exclusion.exists};
 const request=()=>({get:()=>'',body:{colid:999,user:'other@example.invalid'},query:{colid:999}});
 const res={status:0,sendStatus(n){this.status=n;return this;},set(){}};
 try{
  jwt.verify=()=>{throw Error('invalid');};await middleware(request(),res,()=>assert.fail('unauthorized'));assert.equal(res.status,401);
  jwt.verify=()=>({user:'staff@example.invalid'});sessions.actor=async()=>({_id:'123',colid:30,authenticationcolid:30,role:'Student'});await middleware(request(),res,()=>assert.fail('student'));assert.equal(res.status,403);
  sessions.actor=async()=>({_id:'123',colid:30,authenticationcolid:30,role:'All'});User.findOne=()=>({select:()=>({lean:async()=>({role:'All',status:1,photo:'saved-photo'})})});Exclusion.exists=async()=>false;
  const req=request();let allowed=false;await middleware(req,res,()=>{allowed=true;});assert.equal(allowed,true);assert.deepEqual(req.scope,{colid:30,owner:'123'});assert.equal(req.photo,'saved-photo');
  Exclusion.exists=async()=>true;await middleware(request(),res,()=>assert.fail('excluded'));assert.equal(res.status,403);
 }finally{jwt.verify=original.verify;sessions.actor=original.actor;User.findOne=original.find;Exclusion.exists=original.exists;}
});

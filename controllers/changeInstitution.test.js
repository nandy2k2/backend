const {test}=require('node:test'),assert=require('node:assert/strict'),jwt=require('jsonwebtoken');
const router=require('./changeInstitution'),User=require('../Models/user'),sessions=require('../services/linkedInstitutionSession');
const response=()=>({status(code){this.code=code;return this;},json(data){this.data=data;return this;}});
test('cross-colid exception requires privileged identity and password; target colid is authenticated',async()=>{
 const Ins=require('../Models/insdetails'),old={verify:jwt.verify,actor:sessions.actor,find:User.find,ins:Ins.find};
 try {
  jwt.verify=()=>({user:'admin@test',colid:30});let actor={_id:'admin',role:'Student',colid:30};sessions.actor=async()=>actor;
  const guard=router.stack[0].handle,req={get:()=>'',body:{password:'Pablo1803',email:'target@test',colid:999}},res=response();let allowed=false;
  await guard(req,res,()=>{allowed=true;});assert.equal(res.code,403);assert.equal(allowed,false);
  actor={...actor,role:'Sysadmin'};req.body.password='wrong';await guard(req,res,()=>{allowed=true;});assert.equal(allowed,false);
  req.body.password='Pablo1803';await guard(req,res,()=>{allowed=true;});assert(allowed);
  User.find=query=>{assert.deepEqual(Object.keys(query),['email']);assert(query.email.test('TARGET@test'));assert(!query.email.test('other@test'));return {select:()=>({lean:async()=>[{_id:'target',email:'target@test',colid:45}]})};};
  Ins.find=()=>({select:()=>({lean:async()=>[{colid:45,institutionname:'City'}]})});
  await router.stack.find(layer=>layer.route?.path==='/search').route.stack[0].handle(req,res);assert.equal(res.data.targetcolid,30);assert.equal(res.data.rows[0].colid,45);assert.equal(res.data.rows[0].institutionname,'City');
 }finally{jwt.verify=old.verify;sessions.actor=old.actor;User.find=old.find;Ins.find=old.ins;}
});

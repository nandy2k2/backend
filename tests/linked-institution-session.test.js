const test=require('node:test'),assert=require('node:assert/strict');
const Linked=require('../Models/linkedinstitutionds'),User=require('../Models/user');
const session=require('../services/linkedInstitutionSession'),access=require('../services/additionalAccess'),jwt=require('jsonwebtoken');
const identity={user:'parent@test',colid:'99',parentcolid:42,linkedInstitutionId:'507f1f77bcf86cd799439011'};
test('linked actor uses parent user and role with target data scope, without any target account',async t=>{
 const links=t.mock.method(Linked,'exists',async()=>true);const users=t.mock.method(User,'findOne',()=>({select(){return this;},lean:async()=>({_id:'parent-id',colid:42,email:'parent@test',role:'Faculty'})}));
 const actor=await session.actor(identity);assert.equal(actor.colid,99);assert.equal(actor.authenticationcolid,42);assert.equal(actor.role,'Faculty');assert.equal(users.mock.calls[0].arguments[0].colid,42);assert.equal(links.mock.calls[0].arguments[0].linkedcolid,99);
});
test('effective menus use the linked data scope and parent identity',async t=>{
 t.mock.method(jwt,'verify',()=>identity);t.mock.method(Linked,'exists',async()=>true);t.mock.method(User,'findOne',()=>({select(){return this;},lean:async()=>({_id:'parent-id',colid:42,email:'parent@test',role:'All'})}));
 const effective=await access.grantsForRequest({get:()=> 'Bearer linked'});assert.equal(effective.colid,99);assert.equal(effective.actor.authenticationcolid,42);assert.equal(effective.actor.role,'All');
});
test('removed or mismatched link blocks delegated identity resolution',async t=>{t.mock.method(Linked,'exists',async()=>false);await assert.rejects(()=>session.context(identity),/no longer available/);});

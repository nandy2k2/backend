const test=require('node:test'),assert=require('node:assert/strict'),jwt=require('jsonwebtoken'),mongoose=require('mongoose');
const User=require('../Models/user'),Menu=require('../Models/menuaccessds'),Exclusion=require('../Models/userPageExclusion'),access=require('../services/additionalAccess');
const chain=value=>({select(){return this;},sort(){return this;},lean:async()=>value});
test('effective Sysadmin menu bypasses menu rules and exclusions but rejects a different colid',async t=>{
 t.mock.method(access,'grantsForRequest',async()=>({colid:42,actor:{role:'Sysadmin'},rows:[]}));
 const rules=t.mock.method(Menu,'find',()=>{throw Error('Must not query role rules');}),exclusions=t.mock.method(Exclusion,'findOne',()=>{throw Error('Must not query exclusions');});
 const controller=require('../controllers/menuaccessctlrds');let output,code=200;const res={json(value){output=value;},status(value){code=value;return this;}};
 await controller.getMenuAccessRules({query:{colid:42,effective:'1'}},res);assert.equal(output.fullCatalog,true);assert.deepEqual(output.data,[]);assert.equal(rules.mock.calls.length,0);assert.equal(exclusions.mock.calls.length,0);
 await controller.getMenuAccessRules({query:{colid:99,effective:'1'}},res);assert.equal(code,401);
});
test('Sysadmin page bypass requires the actual institution user record to have that role',async t=>{
 const lookup=t.mock.method(User,'exists',async()=>true);assert.equal(await access.hasPage({_id:'u1',colid:42,role:'Sysadmin'},'/any-page'),true);
 const query=lookup.mock.calls[0].arguments[0];assert.equal(query.colid,42);assert.equal(query._id,'u1');assert.ok(query.role.test('Sysadmin'));assert.ok(!query.role.test('Faculty'));
 lookup.mock.mockImplementation(async()=>false);assert.equal(await access.hasPage({_id:'u1',colid:42,role:'Sysadmin'},'/any-page'),false);
});
test('Sysadmin is added to an existing institution role master without role menu assignments',async t=>{
 const router=require('../controllers/manageAllUsers'),Role=mongoose.models.usermanagementrole;
 t.mock.method(jwt,'verify',()=>({colid:42,user:'sysadmin@test'}));t.mock.method(User,'findOne',()=>chain({_id:'u1',colid:42,email:'sysadmin@test',role:'Sysadmin'}));
 t.mock.method(Role,'exists',async query=>!query.name);const write=t.mock.method(Role,'bulkWrite',async()=>({}));t.mock.method(Role,'find',()=>chain([{name:'Sysadmin'}]));const rules=t.mock.method(Menu,'exists',()=>{throw Error('Must not check role menu');});
 const layer=router.stack.find(layer=>layer.route?.path==='/roles'&&layer.route.methods.get);let output;await layer.route.stack[0].handle({query:{colid:99},body:{},get:()=> 'Bearer test'},{set(){},json(value){output=value;},sendStatus(value){throw Error(String(value));},status(){return this;}});
 assert.equal(output[0].name,'Sysadmin');assert.equal(write.mock.calls[0].arguments[0][0].updateOne.filter.colid,42);assert.equal(rules.mock.calls.length,0);
});
test('Sysadmin cannot be restricted through per-user menu exclusions',async t=>{
 const router=require('../controllers/manageAllUsers');t.mock.method(jwt,'verify',()=>({colid:42,user:'sysadmin@test'}));t.mock.method(User,'findOne',()=>chain({_id:'507f1f77bcf86cd799439011',colid:42,email:'sysadmin@test',role:'Sysadmin'}));
 const write=t.mock.method(Exclusion,'findOneAndUpdate',()=>{throw Error('Must not restrict Sysadmin');});let code=200,output;const res={set(){},json(value){output=value;},status(value){code=value;return this;},sendStatus(value){code=value;}};
 const layer=router.stack.find(layer=>layer.route?.path==='/user-access'&&layer.route.methods.post);
 await layer.route.stack[0].handle({query:{},body:{userid:'507f1f77bcf86cd799439011',role:'Sysadmin',denied:['/lms']},get:()=> 'Bearer test'},res);
 assert.equal(code,400);assert.match(output.message,/cannot be restricted/);assert.equal(write.mock.calls.length,0);
});

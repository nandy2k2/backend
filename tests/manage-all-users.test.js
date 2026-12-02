const test=require('node:test'),assert=require('node:assert/strict'),jwt=require('jsonwebtoken');
const router=require('../controllers/manageAllUsers'),User=require('../Models/user'),Menu=require('../Models/menuaccessds');
const mongoose=require('mongoose'),Exclusion=require('../Models/userPageExclusion');
const chain=value=>({select(){return this;},sort(){return this;},lean:async()=>value});
const setup=t=>{t.mock.method(jwt,'verify',()=>({colid:42,user:'admin@example.com'}));t.mock.method(User,'findOne',()=>chain({colid:42,email:'admin@example.com',role:'All'}));};
test('menu2 users are role/colid scoped and do not expose authenticator secrets',async t=>{
 setup(t);const find=t.mock.method(User,'find',()=>chain([{name:'User',email:'u@example.com',password:'visible'}]));
 const result=await call('/menu2/users','get',{role:'Faculty',colid:99});assert.equal(result.status,200);assert.equal(result.data[0].password,'visible');
 const query=find.mock.calls[0].arguments[0];assert.equal(query.colid,42);assert.ok(query.role.test('Faculty'));assert.ok(!query.role.test('Student'));
});
test('menu2 user edits preserve email and role, update latest fields and scope target user',async t=>{
 setup(t);const save=t.mock.method(User,'findOneAndUpdate',()=>chain({_id:'u1',name:'New',email:'old@example.com',password:'new-password'}));
 const result=await call('/menu2/users/update','post',{role:'Faculty',id:'u1',colid:99,changes:{name:'New',password:'new-password'}});
 assert.equal(result.status,200);const [filter,update]=save.mock.calls[0].arguments;
 assert.equal(filter.colid,42);assert.equal(filter._id,'u1');assert.ok(filter.role.test('Faculty'));assert.deepEqual(update,{$set:{name:'New',password:'new-password'}});
 for(const field of ['email','role','colid','authenticatorsecret'])assert.equal((await call('/menu2/users/update','post',{role:'Faculty',id:'u1',changes:{[field]:'changed'}})).status,400);
 assert.equal(save.mock.calls.length,1);
});
test('menu2 display names preserve canonical route/title and stay scoped to selected role and actor colid',async t=>{
 setup(t);const bulk=t.mock.method(Menu,'bulkWrite',async()=>({}));
 const result=await call('/menu2','post',{colid:99,role:'Faculty',pages:[{menugroup:'Academic configuration',groupname:'Tools',groupdisplaytitle:'My tools',title:'Programs',displaytitle:'My programs',path:'/programmanagement',access:'Allow'}]});
 assert.equal(result.status,200);const operation=bulk.mock.calls[0].arguments[0][0].updateMany;
 assert.equal(operation.filter.colid,42);assert.ok(operation.filter.role.test('Faculty'));assert.ok(!operation.filter.role.test('Accounts'));
 assert.equal(operation.update.$set.title,'Programs');assert.equal(operation.update.$set.path,'/programmanagement');assert.equal(operation.update.$set.displaytitle,'My programs');assert.equal(operation.update.$set.groupdisplaytitle,'My tools');assert.equal(operation.update.$set.configured2,true);
});
test('menu2 rejects duplicate or external paths before writing any rules',async t=>{
 setup(t);const bulk=t.mock.method(Menu,'bulkWrite',async()=>({}));
 const page={menugroup:'Group',title:'Page',path:'/one',access:'Allow'};
 assert.equal((await call('/menu2','post',{role:'Faculty',pages:[page,page]})).status,400);
 assert.equal((await call('/menu2','post',{role:'Faculty',pages:[{...page,path:'//external.test'}]})).status,400);
 assert.equal(bulk.mock.calls.length,0);
});
test('menu2 strips display overrides from unchecked pages without affecting another role',async t=>{
 setup(t);const bulk=t.mock.method(Menu,'bulkWrite',async()=>({}));
 const result=await call('/menu2','post',{role:'Faculty',pages:[{menugroup:'Academic configuration',groupname:'Custom',groupdisplaytitle:'Custom display',title:'Programs',displaytitle:'Custom page',path:'/programmanagement',access:'Deny'}]});
 assert.equal(result.status,200);const operation=bulk.mock.calls[0].arguments[0][0].updateMany;
 assert.equal(operation.update.$set.displaytitle,'');assert.equal(operation.update.$set.groupdisplaytitle,'');assert.equal(operation.update.$set.groupname,'Academic configuration');
 assert.ok(operation.filter.role.test('Faculty'));assert.ok(!operation.filter.role.test('Accounts'));assert.equal(operation.filter.colid,42);
});
test('menu2 role loading is scoped and can configure Student without permitting Student admin access',async t=>{
 setup(t);const find=t.mock.method(Menu,'find',()=>chain([]));
 assert.equal((await call('/menu2','get',{role:'Student',colid:99})).status,200);
 const query=find.mock.calls[0].arguments[0];assert.equal(query.colid,42);assert.ok(query.role.test('student'));assert.ok(!query.role.test('All'));
});
test('Student cannot call menu2 administrative save APIs',async t=>{
 t.mock.method(jwt,'verify',()=>({colid:42,user:'student@example.com'}));t.mock.method(User,'findOne',()=>chain({colid:42,email:'student@example.com',role:'Student'}));
 const bulk=t.mock.method(Menu,'bulkWrite',async()=>({}));assert.equal((await call('/menu2','post',{role:'Faculty',pages:[]})).status,403);assert.equal(bulk.mock.calls.length,0);
});
test('institution options are distinct only within authenticated colid',async t=>{
 setup(t);const distinct=t.mock.method(User,'distinct',async()=>['College A','College A ','college a',null,'']);
 const result=await call('/access-institutions','get',{sessioncolid:'42'});
 assert.deepEqual(distinct.mock.calls[0].arguments,['institution',{colid:42}]);assert.deepEqual(result.data,['','College A']);
});
test('different page colid and token colid cannot load institutions',async t=>{
 setup(t);const distinct=t.mock.method(User,'distinct',async()=>['Other']);
 const result=await call('/access-institutions','get',{sessioncolid:'99'});assert.equal(result.status,403);assert.equal(distinct.mock.calls.length,0);
});
async function call(path,method,body={}){
 let status=200,data;const handler=router.stack.find(layer=>layer.route?.path===path&&layer.route.methods[method]).route.stack[0].handle;
 await handler({body,query:body,get:()=> 'Bearer test'},{set(){},status(code){status=code;return this;},sendStatus(code){status=code;},json(value){data=value;}});return {status,data};
}
test('user listing is scoped to actor institution and selected nonstudent role',async t=>{
 setup(t);const find=t.mock.method(User,'find',()=>chain([{name:'Faculty',email:'f@example.com',password:'old',status:1}]));
 assert.equal((await call('/users','get',{colid:99,role:'Faculty'})).status,200);
 assert.deepEqual(find.mock.calls[0].arguments[0],{colid:42,role:'Faculty'});
 assert.equal((await call('/users','get',{role:'Student'})).status,400);
});
test('password edit changes only password for matching user/role/institution',async t=>{
 setup(t);const update=t.mock.method(User,'findOneAndUpdate',()=>chain({_id:'id',password:'new',status:1}));
 const result=await call('/users/update','post',{id:'id',role:'Faculty',field:'password',value:'new',colid:99,status:0});
 assert.equal(result.status,200);
 assert.deepEqual(update.mock.calls[0].arguments[0],{_id:'id',colid:42,role:'Faculty'});
 assert.deepEqual(update.mock.calls[0].arguments[1],{$set:{password:'new'}});
 assert.equal((await call('/users/update','post',{id:'id',role:'Faculty',field:'email',value:'changed'})).status,400);
 assert.equal((await call('/users/update','post',{id:'id',role:'Faculty',field:'password',value:''})).status,400);
});
test('status update preserves password and validates numeric status',async t=>{
 setup(t);const update=t.mock.method(User,'findOneAndUpdate',()=>chain({status:0}));
 assert.equal((await call('/users/update','post',{id:'id',role:'Faculty',field:'status',value:'0'})).status,200);
 assert.deepEqual(update.mock.calls[0].arguments[1],{$set:{status:0}});
 assert.equal((await call('/users/update','post',{id:'id',role:'Faculty',field:'status',value:'invalid'})).status,400);
});
test('menu writes upsert selected role/page rules within institution and reject unsafe links',async t=>{
 setup(t);const bulk=t.mock.method(Menu,'bulkWrite',async()=>({}));
 assert.equal((await call('/menu','post',{role:'Faculty',pages:[{group:'Workload',title:'Workload',path:'/workloadassignment'}]})).status,200);
 const rule=bulk.mock.calls[0].arguments[0][0].updateOne;
 assert.deepEqual(rule.filter,{colid:42,role:'Faculty',path:'/workloadassignment'});assert.equal(rule.update.$set.access,'Allow');
 assert.equal((await call('/menu','post',{role:'Faculty',pages:[{group:'Bad',title:'Bad',path:'//external.com'}]})).status,400);
});
test('menu delete is role and institution scoped',async t=>{
 setup(t);const remove=t.mock.method(Menu,'deleteMany',async()=>({}));const id='111111111111111111111111';
 await call('/menu/delete','post',{role:'Faculty',ids:[id],colid:99});
 assert.deepEqual(remove.mock.calls[0].arguments[0],{colid:42,role:'Faculty',_id:{$in:[id]}});
});
test('staff without manage access cannot retrieve password list',async t=>{
 t.mock.method(jwt,'verify',()=>({colid:42,user:'faculty@example.com'}));t.mock.method(User,'findOne',()=>chain({colid:42,email:'faculty@example.com',role:'Faculty'}));
 t.mock.method(Menu,'exists',async()=>false);t.mock.method(require('../services/additionalAccess'),'hasPage',async()=>false);
 const find=t.mock.method(User,'find',()=>chain([]));assert.equal((await call('/users','get',{role:'Faculty'})).status,403);assert.equal(find.mock.calls.length,0);
});
test('user exclusions save only for matching institution and role without changing role rules',async t=>{
 setup(t);t.mock.method(User,'findOne',q=>chain(q._id?{_id:q._id,role:'Faculty'}:{colid:42,role:'All'}));
 t.mock.method(Menu,'find',()=>chain([{path:'/one',role:'Faculty',access:'Allow'},{path:'/two',role:'All',access:'Allow'}]));
 const save=t.mock.method(Exclusion,'findOneAndUpdate',async()=>({})),changeRole=t.mock.method(Menu,'updateMany',async()=>({}));
 const userid='111111111111111111111111';
 assert.equal((await call('/user-access','post',{userid,role:'Faculty',denied:['/two'],colid:99})).status,200);
 assert.deepEqual(save.mock.calls[0].arguments[0],{colid:42,userid,role:'Faculty'});
 assert.deepEqual(save.mock.calls[0].arguments[1].$set.denied,['/two']);assert.equal(changeRole.mock.calls.length,0);
 assert.equal((await call('/user-access','post',{userid,role:'Faculty',denied:['/not-assigned']})).status,400);
});
test('user access tree includes allowed pages only for chosen role',async t=>{
 setup(t);t.mock.method(User,'findOne',q=>chain(q._id?{_id:q._id,role:'Faculty'}:{colid:42,role:'All'}));
 const find=t.mock.method(Menu,'find',()=>chain([{path:'/one',role:'Faculty',access:'Allow'},{path:'/shared',role:'All',access:'Allow'},{path:'/blocked',role:'All',access:'Allow'},{path:'/blocked',role:'Faculty',access:'Deny'}]));t.mock.method(Exclusion,'findOne',()=>chain({denied:['/one']}));
 const result=await call('/user-access','get',{userid:'111111111111111111111111',role:'Faculty'});
 assert.equal(result.status,200);assert.equal(find.mock.calls[0].arguments[0].colid,42);assert.ok(find.mock.calls[0].arguments[0].role.$in[0].test('faculty'));assert.deepEqual(result.data.rules.map(row=>row.path).sort(),['/one','/shared']);assert.deepEqual(result.data.denied,['/one']);
});
test('saving role tree denies deselected pages and upserts selected pages atomically',async t=>{
 setup(t);t.mock.method(mongoose,'startSession',async()=>({withTransaction:fn=>fn(),endSession:async()=>{}}));
 const deny=t.mock.method(Menu,'updateMany',async()=>({})),allow=t.mock.method(Menu,'bulkWrite',async()=>({}));
 const result=await call('/menu/tree','post',{role:'Faculty',pages:[{group:'Group',title:'One',path:'/one'}]});
 assert.equal(result.status,200);assert.deepEqual(deny.mock.calls[0].arguments[0],{colid:42,role:'Faculty',path:{$nin:['/one']}});assert.equal(deny.mock.calls[0].arguments[1].$set.access,'Deny');assert.equal(allow.mock.calls[0].arguments[0][0].updateOne.update.$set.access,'Allow');
});
test('effective menu applies user exclusions after additional grants',async t=>{
 const id='111111111111111111111111';
 t.mock.method(require('../services/additionalAccess'),'grantsForRequest',async()=>({colid:42,actor:{_id:id,role:'Faculty'},rows:[{group:'Extra',pages:[{path:'/blocked',title:'Blocked'}]}]}));
 t.mock.method(Menu,'find',()=>chain([{role:'Faculty',path:'/allowed',access:'Allow'},{role:'Faculty',path:'/blocked',access:'Allow'}]));
 const lookup=t.mock.method(Exclusion,'findOne',()=>chain({denied:['/blocked']}));
 let data;await require('../controllers/menuaccessctlrds').getMenuAccessRules({query:{colid:'42',effective:'1'}},{json(value){data=value;},status(){return this;}});
 assert.ok(data.data.filter(row=>row.path==='/blocked').every(row=>row.access==='Deny'&&row.userDenied));
 assert.equal(data.data.find(row=>row.path==='/allowed').access,'Allow');
 assert.deepEqual(lookup.mock.calls[0].arguments[0],{colid:42,userid:id,role:'Faculty'});
});
test('login menu only queries the actual role, not shared All role assignments',async t=>{
 t.mock.method(require('../services/additionalAccess'),'grantsForRequest',async()=>({colid:42,actor:{_id:'u1',role:'Faculty'},rows:[]}));
 const find=t.mock.method(Menu,'find',()=>chain([]));t.mock.method(Exclusion,'findOne',()=>chain(null));
 await require('../controllers/menuaccessctlrds').getMenuAccessRules({query:{colid:'42',effective:'1'}},{json(){},status(){return this;}});
 const query=find.mock.calls[0].arguments[0];assert.equal(query.colid,42);assert.ok(query.role.test('faculty'));assert.ok(!query.role.test('All'));assert.ok(!query.role.test('Accounts'));
});

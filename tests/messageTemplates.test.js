const test=require('node:test'),assert=require('node:assert/strict');
const router=require('../controllers/messagetemplatectlrds'),Model=require('../Models/messagetemplateds'),User=require('../Models/user'),jwt=require('jsonwebtoken');
function setup(t){
 t.mock.method(jwt,'verify',()=>({colid:42,user:'staff@example.com'}));
 t.mock.method(User,'findOne',query=>{assert.equal(query.colid,42);assert.equal(query.email.test('STAFF@example.com'),true);return {select:()=>({lean:async()=>({colid:42,email:'staff@example.com'})})};});
}
async function call(path,method,body={},query={}){
 const result={status:200};const res={status(value){result.status=value;return this;},json(data){result.body=data;return this;}};
 await router.stack.find(layer=>layer.route?.path===path&&layer.route.methods[method]).route.stack[0].handle({body,query,get:()=> 'Bearer test'},res);
 return result;
}
test('template fields validate all supported modes and allow blank subjects',()=>{
 for(const mode of ['Email','whatsapp','sms']){const row=router.fields({name:' Test ',mode,message:' Hello ',colid:99});assert.equal(row.mode,mode.toLowerCase());assert.equal(row.subject,'');assert.equal(row.name,'Test');assert.equal(row.colid,undefined);}
 assert.throws(()=>router.fields({name:'Test',mode:'fax',message:'x'}),/required/);assert.throws(()=>router.fields({name:'',mode:'email',message:'x'}),/required/);
});
test('create and update use authenticated institution regardless of submitted colid',async t=>{
 setup(t);let written,filter;
 t.mock.method(Model,'create',async row=>(written=row));
 let result=await call('/','post',{name:'Welcome',mode:'email',subject:'Hello',message:'Welcome!',colid:99});assert.equal(result.status,200);assert.equal(written.colid,42);assert.equal(written.updatedby,'staff@example.com');
 t.mock.method(Model,'findOneAndUpdate',async(query,update)=>{filter=query;written=update.$set;return {_id:'id',...written};});
 await call('/','post',{id:'id',name:'Updated',mode:'sms',message:'New message',colid:99});assert.deepEqual(filter,{_id:'id',colid:42});assert.equal(written.mode,'sms');assert.equal(written.colid,undefined);
});
test('list filters are institution scoped and treat search text literally',async t=>{
 setup(t);let filter;t.mock.method(Model,'find',query=>{filter=query;return {sort:()=>({lean:async()=>[]})};});
 await call('/','get',{}, {colid:99,name:'a.b',mode:'sms'});assert.equal(filter.colid,42);assert.ok(filter.name.test('a.b'));assert.ok(!filter.name.test('axb'));
});
test('bulk upload skips invalid rows and deletion remains institution scoped',async t=>{
 setup(t);let rows,filter;t.mock.method(Model,'insertMany',async data=>{rows=data;});
 const result=await call('/bulk','post',{colid:99,rows:[{name:'Valid',mode:'whatsapp',message:'Hello'},{name:'Invalid',mode:'fax',message:'Hello'}]});
 assert.equal(result.body.saved,1);assert.equal(result.body.errors[0].row,3);assert.equal(rows[0].colid,42);
 t.mock.method(Model,'deleteMany',async query=>{filter=query;return {deletedCount:1};});await call('/delete','post',{ids:['one','two'],colid:99});assert.deepEqual(filter,{colid:42,_id:{$in:['one','two']}});
});
test('student and invalid staff sessions cannot access templates',async t=>{
 setup(t);User.findOne.mock.mockImplementation(()=>({select:()=>({lean:async()=>null})}));const result=await call('/','get');assert.equal(result.status,403);
});

const test=require('node:test'),assert=require('node:assert/strict');
const router=require('../controllers/institutionLogin'),Institution=require('../Models/academicmasterinstitutionds');
const chain=value=>({select(){return this;},sort(){return this;},lean:async()=>value});
async function call(path,method,input){let status=200,data;await router.stack.find(layer=>layer.route?.path===path&&layer.route.methods[method]).route.stack[0].handle({query:input,body:input},{status(code){status=code;return this;},json(value){data=value;}});return {status,data};}
test('public institution list is scoped to querystring colid',async t=>{
 const lookup=t.mock.method(Institution,'find',()=>chain([{institution:'College'}]));
 assert.equal((await call('/institutions','get',{colid:'42'})).status,200);assert.deepEqual(lookup.mock.calls[0].arguments[0],{colid:42});
 assert.equal((await call('/institutions','get',{colid:'invalid'})).status,400);
});
test('login cannot select an institution from another colid',async t=>{
 const lookup=t.mock.method(Institution,'findOne',()=>chain(null));const id='111111111111111111111111';
 const result=await call('/login','post',{colid:42,institutionid:id,email:'user@example.com',password:'example'});
 assert.equal(result.status,400);assert.deepEqual(lookup.mock.calls[0].arguments[0],{_id:id,colid:42});
});

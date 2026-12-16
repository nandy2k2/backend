const {test}=require('node:test'),assert=require('node:assert/strict');
const User=require('../Models/user'),Signature=require('../Models/usersignatureds');
test('deputy signature lookup uses role users and signatures in the same colid',async()=>{
 const originalUser=User.find,originalSignature=Signature.findOne;
 try {
  User.find=query=>{assert.equal(query.colid,30);assert(query.role.test('Deputy COE'));assert(query.role.test('Deputy Controller of Examinations'));assert(!query.role.test('COE'));return {select:()=>({lean:async()=>[{email:'deputy@example.com'}]})};};
  Signature.findOne=query=>{assert.equal(query.colid,30);assert.equal(query.status.$ne,'Inactive');assert(query.useremail.$in[0].test('DEPUTY@example.com'));assert(!query.useremail.$in[0].test('other@example.com'));return {sort:()=>({select:()=>({lean:async()=>({signaturelink:'https://example.com/sign.png'})})})};};
  assert.equal((await require('./deputyCoeSignature')(30)).signaturelink,'https://example.com/sign.png');
 } finally {User.find=originalUser;Signature.findOne=originalSignature;}
});

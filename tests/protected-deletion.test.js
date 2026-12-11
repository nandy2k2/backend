const test = require('node:test'), assert = require('node:assert/strict');
const { protectedDeletion, protectedDeletionPath } = require('../middleware/protectedDeletion');
const audit = require('../services/deleteAudit');
const { Password } = require('../Models/offerletter2ds');
const salt = 'delete-test-salt', passwordhash = require('node:crypto').scryptSync('Institution123', salt, 64).toString('hex');
const paths = ['/api/v2/studentledgermaster/delete', '/api/v2/studentledgermaster/bulk-delete', '/deletestudentledger', '/deleteallledgerentry', '/api/v2/deleteledgerstudbyfac', '/api/v2/ds1deleteuser', '/api/v2/ds1bulkdeleteuser', '/mbusers-delete', '/mbusers-bulk-delete', '/api/v2/user-data-delete', '/api/v2/student-data-upload-format-1/delete', '/api/v2/manage-all-users/menu/delete', '/api/v2/hr-biometric-attendance/delete', '/api/v2/hrattendance/delete', '/api/v2/hrattendance/matrix/delete', '/api/v2/neplms/timetable/delete', '/api/v2/neplms/otp-attendance-configuration/delete', '/api/v2/deleteexamtimetablebyfac', '/api/v2/deleteclassnewbyfac'];
function response() {return {statusCode:200,status(value){this.statusCode=value;return this;},json(value){this.data=value;return this;}};}
const actor=role=>({colid:42,actoremail:'staff@test',actorrole:role,identitysource:'Authenticated token'});
test('All and Sysadmin require the deletion password across legacy, current, bulk and other modules', async t => {
  let current; t.mock.method(audit,'actorFor',async()=>current);
  for (const url of [...paths,'/api/v2/examroll/delete','/api/v2/crm2/leads/delete','/api/v2/delete-audit-log/delete']) for (const role of ['All','Sysadmin',' all ','SYSADMIN']) for (const password of [undefined,'wrong','Pablo1803']) {
    current={...actor(role),actoremail:`${url}:${role}:${password}@test`};
    const req={originalUrl:url,method:'POST',get:()=>password,body:{role:'Faculty'}};let reached=false;const res=response();
    await protectedDeletion(req,res,()=>{reached=true;});
    assert.equal(reached,password==='Pablo1803',`${url}: ${role}`);
    if(!reached){assert.equal(res.statusCode,password?403:428);assert.equal(res.data.code,'DELETE_PASSWORD_REQUIRED');}
  }
});
test('all other roles require the current institution Access password, ignoring browser role',async t=>{
  let current;t.mock.method(audit,'actorFor',async()=>current);
  t.mock.method(Password,'findOne',query=>{assert.deepEqual(query,{colid:42,active:'Yes'});return {select(value){assert.equal(value,'+passwordhash +salt');return this;},lean:async()=>({salt,passwordhash})};});
  for(const role of ['Faculty','Student','Admin','Counselor'])for(const password of [undefined,'wrong','Pablo1803','Institution123']){current={...actor(role),actoremail:`${role}:${password}@test`};let reached=false;const res=response();await protectedDeletion({originalUrl:'/api/v2/users/delete',method:'POST',body:{role:'All',colid:99},get:()=>password},res,()=>{reached=true;});assert.equal(reached,password==='Institution123');if(!reached)assert.equal(res.data.code,'DELETE_PASSWORD_REQUIRED');}
});
test('missing or unavailable Access password fails closed',async t=>{
 t.mock.method(audit,'actorFor',async()=>actor('Faculty'));
 t.mock.method(Password,'findOne',()=>({select(){return this;},lean:async()=>null}));
 const req={originalUrl:'/api/v2/crm2/leads/delete',method:'POST',get:()=> 'Institution123'};
 const res=response();await protectedDeletion(req,res,()=>assert.fail('Must not delete'));assert.equal(res.statusCode,403);assert.equal(res.data.code,'DELETE_ACCESS_PASSWORD_NOT_CONFIGURED');
 Password.findOne.mock.mockImplementation(()=>{throw Error('Unavailable');});const failed=response();await protectedDeletion(req,failed,()=>assert.fail());assert.equal(failed.statusCode,503);
});
test('read/create/search/audit annotations and OPTIONS do not ask for a deletion password',async t=>{
  t.mock.method(audit,'actorFor',async()=>assert.fail('Read actions must not resolve deletion actors'));
  for (const path of ['/api/v2/hrattendance', '/api/v2/neplms/timetable/save', '/api/v2/user-data-options', '/api/v2/studentledgermaster/list','/api/v2/delete-audit-log/options','/api/v2/delete-audit-log/search','/api/v2/delete-audit-log/save','/api/v2/delete-audit-log/507f1f77bcf86cd799439011']) {assert.equal(protectedDeletionPath(path),false,path);let reached=false;await protectedDeletion({originalUrl:path,method:'POST'},response(),()=>{reached=true;});assert.equal(reached,true);}
  for(const path of ['/api/v2/crm2/leads/delete','/api/v1/deletealllibrarybyuser','/api/v2/purchase2/delete','/api/v2/ds1bulkdeleteuser'])assert.equal(protectedDeletionPath(path),true,path);
  assert.equal(protectedDeletionPath('/api/v2/users/123','DELETE'),true);
  assert.equal(protectedDeletionPath('/api/v2/neplms/timetable/delete', 'OPTIONS'), false);
});
test('unverified or unavailable identity is blocked instead of trusting a browser role or skipping protection',async t=>{
  let current={actorrole:'All',identitysource:'Unauthenticated legacy request'};t.mock.method(audit,'actorFor',async()=>current);
  let reached=false;const req={originalUrl:'/api/v2/users/delete',method:'POST',body:{role:'Faculty'},get:()=> 'Pablo1803'},res=response();
  await protectedDeletion(req,res,()=>{reached=true;});assert.equal(res.statusCode,401);assert.equal(reached,false);
  current={...actor('All'),identitysource:'Signed token; account unavailable'};const second=response();await protectedDeletion(req,second,()=>{reached=true;});assert.equal(second.statusCode,401);assert.equal(reached,false);
});
test('incorrect passwords are rate limited and the limit expires without changing login-password rules',async t=>{
  t.mock.method(audit,'actorFor',async()=>({...actor('Sysadmin'),actoremail:'limited@test'}));let now=1000;t.mock.method(Date,'now',()=>now);
  const req={originalUrl:'/api/v2/fees/delete',method:'POST',get:()=> 'wrong'};
  for(let i=0;i<10;i++){const res=response();await protectedDeletion(req,res,()=>assert.fail());assert.equal(res.statusCode,403);}
  const blocked=response();await protectedDeletion(req,blocked,()=>assert.fail());assert.equal(blocked.statusCode,429);
  now+=15*60000+1;let reached=false;await protectedDeletion({...req,get:()=> 'Pablo1803'},response(),()=>{reached=true;});assert.equal(reached,true);
});
test('guard is installed before deletion-capable API routers and after session initialization',()=>{
 const app=require('node:fs').readFileSync(require.resolve('../app.js'),'utf8');
 const guard=app.indexOf("app.use(require('./middleware/protectedDeletion').protectedDeletion)");
 assert.ok(guard>app.indexOf('app.use(session('));assert.ok(guard<app.indexOf("app.use('/api/v2/delete-audit-log'"));assert.ok(guard<app.indexOf("app.use('/api/v2/fee-configuration-new'"));
});

const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const ID='111111111111111111111111';
function fixture(settings={}){
 const routes={},calls=[];let guard;
 const chain=value=>({select(){return this;},sort(){return this;},limit(){return this;},lean:async()=>value});
 function Program(row){this.validate=async()=>{calls.push(['validate',row]);};}
 for(const [name,value]of Object.entries({find:query=>{calls.push(['program-find',query]);return chain([{_id:ID,program:'Science',programcode:'BSC'}]);},create:async row=>calls.push(['program-create',row]),findOneAndUpdate:async(q,u)=>{calls.push(['program-update',q,u]);return settings.missing?null:{};},updateOne:async(q,u)=>calls.push(['program-upsert',q,u]),deleteMany:async q=>{calls.push(['program-delete',q]);return {deletedCount:1};}}))Program[name]=value;
 const Contact={find:query=>{calls.push(['contact-find',query]);return chain([]);},create:async row=>calls.push(['contact-create',row]),findOneAndUpdate:async(q,u)=>{calls.push(['contact-update',q,u]);return {};},deleteMany:async q=>{calls.push(['contact-delete',q]);return {deletedCount:1};}};
 const deps={express:{Router:()=>({use:fn=>{guard=fn;},get:(p,fn)=>routes['GET '+p]=fn,post:(p,fn)=>routes['POST '+p]=fn})},jsonwebtoken:{verify:token=>{if(token!=='session')throw Error();return {colid:42,user:'admin@test'};}},mongoose:require('mongoose'),'../Models/mprograms':Program,'../Models/universitycontactds':Contact,'../Models/academicmasterinstitutionds':{exists:async q=>{calls.push(['institution',q]);return q.institution==='College A';},find:()=>chain([{institution:'College A'}])},'../Models/academicdesignationds':{find:()=>chain([{designation:'Registrar'}])},'../Models/user':{find:q=>{calls.push(['user-find',q]);return chain([]);}},'./mprogramsmanagementctlrds':{programPayload:require('../controllers/mprogramsmanagementctlrds').programPayload,resolveIncharge:async()=>{}},'../services/linkedInstitutionSession':{actor:async()=>({colid:42,email:'admin@test',role:settings.role||'All',_id:ID})},'../Models/userPageExclusion':{exists:async()=>!!settings.excluded},'../Models/menuaccessds':{exists:async()=>!!settings.assigned},'../services/additionalAccess':{hasPage:async()=>!!settings.additional}};
 deps['../Models/academicmasterfacultyds']={find:()=>chain([])};
 deps['../Models/academicmasterdepartmentds']={find:()=>chain([])};
 vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/universitysetupctlrds'),'utf8'),{require:n=>{assert.ok(deps[n],n);return deps[n];},module:{exports:{}},process:{env:{JWT_SECRET:'test'}}});
 return {calls,async call(route,kind='programs',body={},query={},token='session'){
  const req={params:{kind},body,query,get:()=>`Bearer ${token}`},res={statusCode:200,status(v){this.statusCode=v;return this;},json(data){this.data=data;return this;}};let next=false;await guard(req,res,()=>next=true);if(next)await routes[route](req,res);return res;
 }};
}
test('institute programs load only the selected master institute and verified colid',async()=>{
 const f=fixture();assert.equal((await f.call('GET /:kind','programs',{},{})).statusCode,400);
 assert.equal((await f.call('GET /:kind','programs',{}, {institution:'Other college',colid:99})).statusCode,400);
 assert.equal((await f.call('GET /:kind','programs',{}, {institution:'College A',colid:99})).statusCode,200);
 assert.equal(f.calls.find(c=>c[0]==='program-find')[1].colid,42);assert.equal(f.calls.find(c=>c[0]==='program-find')[1].institution,'College A');
});
test('save and bulk imports use the same program master and cannot change the selected institute or tenant',async()=>{
 const f=fixture(),body={institution:'College A',colid:99,user:'forged',program:'Science',programcode:'BSC',year:'2026-27',semestertype:'Semester'};
 assert.equal((await f.call('POST /:kind/save','programs',body)).statusCode,200);
 const value=f.calls.find(c=>c[0]==='program-create')[1];assert.equal(value.colid,42);assert.equal(value.user,'admin@test');assert.equal(value.institution,'College A');
 const res=await f.call('POST /:kind/bulk','programs',{institution:'College A',rows:[{...body,institution:'Other college'}, {program:'Invalid'}]});assert.equal(res.data.saved,1);assert.equal(res.data.errors[0].row,3);
 const upsert=f.calls.find(c=>c[0]==='program-upsert');assert.equal(upsert[1].colid,42);assert.equal(upsert[1].institution,'College A');assert.equal(upsert[2].$set.institution,'College A');
});
test('program edit and bulk delete constrain IDs by institute and tenant',async()=>{
 const f=fixture();await f.call('POST /:kind/save','programs',{institution:'College A',id:ID,program:'Science',programcode:'BSC'});
 await f.call('POST /:kind/delete','programs',{institution:'College A',ids:[ID]});
 for(const name of ['program-update','program-delete']){const q=f.calls.find(c=>c[0]===name)[1];assert.equal(q.colid,42);assert.equal(q.institution,'College A');}
 assert.equal((await fixture({missing:true}).call('POST /:kind/save','programs',{institution:'College A',id:ID,program:'Science',programcode:'BSC'})).statusCode,400);
});
test('officers and MIS lists are separate scoped directories, not user accounts',async()=>{
 const f=fixture();for(const kind of ['officers','mis']){
  const res=await f.call('POST /:kind/save',kind,{name:'Person',designation:'Registrar',email:'person@example.com',phone:'9000000000',location:'Campus',colid:99});assert.equal(res.statusCode,200);
  const row=f.calls.filter(c=>c[0]==='contact-create').at(-1)[1];assert.equal(row.kind,kind);assert.equal(row.colid,42);
  await f.call('GET /:kind',kind);await f.call('POST /:kind/delete',kind,{ids:[ID]});
 }
 assert.equal((await f.call('POST /:kind/save','officers',{name:'Person',email:'invalid'})).statusCode,400);
 const res=await f.call('POST /:kind/bulk','mis',{rows:[{name:'Valid',email:'valid@example.com'},{email:'missing@example.com'}]});assert.equal(res.data.saved,1);assert.equal(res.data.errors.length,1);
});
test('verified login and role/page grants are required including Additional Access and exclusions',async()=>{
 assert.equal((await fixture().call('GET /:kind','mis',{}, {},'invalid')).statusCode,401);
 assert.equal((await fixture({role:'Faculty'}).call('GET /:kind','mis')).statusCode,403);
 for(const settings of [{role:'Faculty',assigned:true},{role:'Faculty',additional:true},{role:'Sysadmin',excluded:true}])assert.equal((await fixture(settings).call('GET /:kind','mis')).statusCode,200);
 assert.equal((await fixture({role:'Faculty',assigned:true,excluded:true}).call('GET /:kind','mis')).statusCode,403);
});

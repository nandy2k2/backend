const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {generate,styles}=require('../services/undertaking1');
const ID='111111111111111111111111';
test('source undertaking retains seven clauses, dynamic personal fields and Legal print format',()=>{
 const html=generate({name:'New Person',designation:'Registrar'},{name:'New Institution',address:'New Street\nNew City'},'11/12/2026');
 assert.doesNotMatch(html,/Kiran Bhatt|Librarian|St\. Kabir|Ahmedabad|\{\{/);assert.match(html,/Registrar <\/strong>at New Institution/);assert.match(html,/<ol start="3">/);
 for(const text of ['Non-Resignation Period','Mandatory Service / Financial Liability','Cheque Bond Against Resignation before 2 Years','Acknowledgement of Probation Period','Breach of Terms and Disciplinary Action','Termination for Unsatisfactory Performance','Notice for Termination During Probationary Period'])assert.ok(html.includes(text));
 assert.match(html,/<strong>Name:<\/strong> New Person/);assert.match(html,/11\/12\/2026/);assert.match(html,/Signature:<\/strong> _/);assert.match(styles,/size:legal portrait/);
});
test('missing identity details are not silently invented and database text is HTML escaped',()=>{
 assert.throws(()=>generate({name:'Person'},{name:'College'},'date'),/designation/);
 assert.throws(()=>generate({name:'Person',designation:'Role'},{},'date'),/institution/);
 assert.match(generate({name:'<script>bad()</script>',designation:'Role'},{name:'College'},'date'),/&lt;script&gt;/);
});
function fixture(options={}){
 const routes={},calls=[];let guard;
 const chain=value=>({select(v){calls.push(['select',v]);return this;},sort(){return this;},limit(n){calls.push(['limit',n]);return this;},lean:async()=>value});
 const deps={express:{Router:()=>({use:fn=>guard=fn,get:(p,fn)=>routes['GET '+p]=fn,post:(p,fn)=>routes['POST '+p]=fn})},jsonwebtoken:{verify:token=>{if(token!=='session')throw Error();return {user:'admin@test',colid:42};}},mongoose:require('mongoose'),'../Models/user':{findOne:q=>{calls.push(['person',q]);return chain(options.missing?null:{_id:ID,name:'Database Person',designation:'Database Role',institution:'CODE',email:'person@example.com'});},find:q=>{calls.push(['users',q]);return chain([]);},distinct:async(field,q)=>{calls.push(['distinct',field,q]);return ['Value'];}},'../Models/insdetails':{findOne:q=>{calls.push(['institution',q]);return chain({institutionname:options.otherInstitution?'Other College':'Database College',address:'Configured address'});}},'../Models/academicmasterinstitutionds':{findOne:q=>{calls.push(['master',q]);return chain({institution:'Database College'});}},'../services/undertaking1':require('../services/undertaking1'),'../services/linkedInstitutionSession':{actor:async()=>({colid:42,email:'admin@test',role:options.role||'All',_id:ID})},'../Models/userPageExclusion':{exists:async()=>!!options.excluded},'../Models/menuaccessds':{exists:async()=>!!options.assigned},'../services/additionalAccess':{hasPage:async()=>!!options.additional}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/undertaking1ctlrds'),'utf8'),{require:n=>{assert.ok(deps[n],n);return deps[n];},module:{exports:{}},process:{env:{JWT_SECRET:'test'}},Date});
 return {calls,async call(route,body={},query={},token='session'){
  const req={body,query,get:()=>`Bearer ${token}`},res={statusCode:200,status(v){this.statusCode=v;return this;},json(data){this.data=data;return this;}};let next=false;await guard(req,res,()=>next=true);if(next)await routes[route](req,res);return res;
 }};
}
test('generation uses current database identity and verified colid rather than browser values',async()=>{
 const f=fixture(),r=await f.call('POST /generate',{userid:ID,date:'2026-12-11',colid:99,name:'Forged',designation:'Forged'});assert.equal(r.statusCode,200);assert.match(r.data.html,/Database Person/);assert.doesNotMatch(r.data.html,/Forged/);assert.match(r.data.html,/Configured address/);
 for(const key of ['person','institution','master'])assert.equal(f.calls.find(c=>c[0]===key)[1].colid,42);
 const other=await fixture({otherInstitution:true}).call('POST /generate',{userid:ID,date:'2026-12-11'});assert.doesNotMatch(other.data.html,/Configured address/);
 assert.equal((await fixture({missing:true}).call('POST /generate',{userid:ID,date:'2026-12-11'})).statusCode,404);
 assert.equal((await f.call('POST /generate',{userid:ID,date:'2026-02-30'})).statusCode,400);
});
test('remote search is scoped, bounded, escaped and returns no credentials',async()=>{
 const f=fixture();assert.equal((await f.call('GET /users',{}, {search:'a.*',colid:99,role:'Faculty'})).statusCode,200);
 const q=f.calls.find(c=>c[0]==='users')[1];assert.equal(q.colid,42);assert.equal(q.role,'Faculty');assert.equal(q.$or[0].name.$regex,'a\\.\\*');assert.equal(f.calls.find(c=>c[0]==='limit')[1],50);
 for(const c of f.calls.filter(c=>c[0]==='select'))assert.doesNotMatch(c[1],/password|authenticator/i);
});
test('login, role grants, additional access and per-user exclusions apply',async()=>{
 assert.equal((await fixture().call('GET /options',{}, {},'invalid')).statusCode,401);
 assert.equal((await fixture({role:'Faculty'}).call('GET /options')).statusCode,403);
 for(const options of [{role:'Faculty',assigned:true},{role:'Faculty',additional:true},{role:'Sysadmin',excluded:true}])assert.equal((await fixture(options).call('GET /options')).statusCode,200);
 assert.equal((await fixture({role:'Faculty',assigned:true,excluded:true}).call('GET /options')).statusCode,403);
});

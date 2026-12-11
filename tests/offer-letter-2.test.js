const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),crypto=require('node:crypto');
const {render,salarySummary,sanitize}=require('../services/offerLetter2'),presets=require('../services/offerLetter2Presets.json');
const values={name:'New Candidate',email:'new@test',phone:'9000000000',candidateaddress:'New Street\nNew City',designation:'New Role',department:'Science',institutionname:'New Institution',institutionaddress:'New Campus',institutionlogo:'',letterdate:'11/12/2026',joiningdate:'01/01/2027',contractenddate:'31/12/2027',bondenddate:'31/12/2027',jurisdiction:'New City',signatoryname:'Authorized Person',signatorydesignation:'Registrar',salarymode:'CTC',ctc:12500};
const components=[{component:'Basic',amount:10000,type:'Credit'},{component:'Employee deduction',amount:500,type:'Deduction'},{component:'Employer benefit',amount:500,type:'Employer contribution'},{component:'CTC',amount:999999,type:'Credit'}];
test('all seven source letters are anonymized, keep their substantive terms and support all salary modes',()=>{
 assert.equal(presets.length,7);
 for(const preset of presets){assert.ok(preset.sourcehash);assert.match(preset.htmlcontent,/\{\{institutionname\}\}/);assert.match(preset.htmlcontent,/\{\{name\}\}/);assert.match(preset.htmlcontent,/\{\{salaryclause\}\}/);assert.doesNotMatch(preset.htmlcontent,/Bhavsar|Darji|Beenal|Sadhnani|Arora|Vidani|Jaiswal|Trivedi|SKIPS|St\. Kabir|29,000|32,900|1,10,000|65,000/);
  for(const mode of ['CTC','Not mentioned','Include salary details']){const result=render(preset.htmlcontent,{...values,salarymode:mode},mode==='Include salary details'?salarySummary(components):undefined);assert.doesNotMatch(result.html,/\{\{/);assert.match(result.html,/New Candidate/);if(mode==='Not mentioned'){assert.equal(result.summary,null);assert.doesNotMatch(result.html,/12,500|Annexure I: Details/);}else if(mode==='CTC'){assert.match(result.html,/12,500\.00/);assert.doesNotMatch(result.html,/Annexure I: Details/);}else assert.match(result.html,/Annexure I: Details of CTC Structure/);}
 }
 assert.match(presets[1].htmlcontent,/Security Cheque/);assert.match(presets[4].htmlcontent,/academic responsibilities/);assert.match(presets[6].htmlcontent,/Peak Season/);
});
test('CTC includes earnings and employer benefits, not deductions or double-counted summary rows',()=>{
 const result=salarySummary(components);assert.equal(result.monthlyctc,10500);assert.equal(result.annualctc,126000);assert.equal(result.net,9500);assert.equal(result.components.length,3);
 assert.throws(()=>salarySummary([{component:'Invalid',amount:-1,type:'Credit'}]));assert.throws(()=>salarySummary([{component:'Basic',amount:1,type:'Unrecognized'}]));
});
test('candidate text is escaped and templates cannot inject scripts, handlers or external tracking images',()=>{
 const safe=sanitize('<script>bad()</script><p onclick="bad()">{{name}}</p><img src="https://tracker.test/{{name}}"><iframe src="https://evil"></iframe>');
 assert.doesNotMatch(safe,/script|onclick|iframe|tracker/);
 const result=render(safe,{...values,name:'<script>alert(1)</script>',salarymode:'Not mentioned'});assert.match(result.html,/&lt;script&gt;/);assert.doesNotMatch(result.html,/<script>/);
 assert.throws(()=>render('<p>{{unrecognized}}</p>',values),/Unknown merge fields/);
});
const ID='111111111111111111111111',TEMPLATE='222222222222222222222222',CANDIDATE='333333333333333333333333',STRUCTURE='444444444444444444444444';
const salt='test-salt',hash=crypto.scryptSync('Configured123',salt,64).toString('hex');
function fixture(settings={}){
 const routes={},calls=[];let guard;
 const chain=value=>({select(v){calls.push(['select',v]);return this;},sort(){return this;},lean:async()=>value});
 const config={_id:ID,colid:42,active:'Yes',revision:1,salt,passwordhash:hash};
 const deps={express:{Router:()=>({use:fn=>{guard=fn;},get:(p,fn)=>{routes['GET '+p]=fn;},post:(p,fn)=>{routes['POST '+p]=fn;}})},jsonwebtoken:{verify:token=>{if(token==='invalid')throw Error();return token==='session'?{user:'staff@test',colid:42}:{purpose:'offer-letter-2-access',user:settings.otherUser?'other@test':'staff@test',colid:42,passwordid:ID,revision:settings.oldRevision?0:1};},sign:(payload,secret,options)=>{calls.push(['grant',payload,options]);return 'page-grant';}},mongoose:require('mongoose'),'node:crypto':crypto,'node:util':require('node:util'),'../Models/offerletter2ds':{Password:{findOne:()=>chain(settings.inactive?null:config),exists:async q=>{calls.push(['verify-password',q]);return !settings.inactive&&q.revision===1;},find:()=>chain([{_id:ID,active:'Yes'}]),create:async row=>{calls.push(['password-create',row]);},findOneAndUpdate:async(q,update)=>{calls.push(['password-update',q,update]);return config;}},Template:{findOne:q=>{calls.push(['template',q]);return chain({_id:TEMPLATE,templatename:'Test',htmlcontent:'<p>{{name}}</p><p>{{salaryclause}}</p><section>{{salarydetails}}</section>'});},find:()=>chain([]),bulkWrite:async rows=>{calls.push(['seed',rows]);}},Seed:{exists:async()=>true}},'../services/offerLetter2':require('../services/offerLetter2'),'../services/offerLetter2Presets.json':presets,'../services/linkedInstitutionSession':{actor:async()=>({_id:'actor',colid:42,email:'staff@test',role:settings.role||'All'})},'../Models/userPageExclusion':{exists:async()=>false},'../Models/menuaccessds':{exists:async()=>false},'../services/additionalAccess':{hasPage:async()=>false},'../Models/recruitmentapplicationds':{findOne:q=>{calls.push(['candidate',q]);return chain({_id:CANDIDATE,applicantname:'New Candidate',email:'new@test',phone:'9000000000',jobid:'JOB',customfields:{address:'Candidate Street'}});}},'../Models/recruitmentjobpostds':{findOne:q=>{calls.push(['job',q]);return chain({title:'Lecturer',department:'Science'});}},'../Models/hrstructure':{exists:async q=>{calls.push(['structure',q]);return true;}},'../Models/hrstructuresal':{find:q=>{calls.push(['components',q]);return chain(components);}},'../Models/insdetails':{findOne:q=>{calls.push(['institution',q]);return chain({institutionname:'New Institution',address:'New Campus'});}}};
 deps['../Models/offerletter2ds'].Password.collection={createIndex:async()=> 'active_password_index'};
 deps['../services/allRoleLogin']=require('../services/allRoleLogin');
 deps['../Models/recruitmentjobpostds'].find=()=>chain([]);
 deps['../Models/hrstructure'].find=()=>chain([]);
 const verify=deps.jsonwebtoken.verify;deps.jsonwebtoken.verify=token=>{if(token==='settings-grant')return {purpose:'access-password-settings',user:'staff@test',colid:42};if(!['session','grant','page-grant'].includes(token))throw Error('Invalid token');return verify(token);};
 let seeded=!settings.unseeded;deps['../Models/offerletter2ds'].Seed.exists=async()=>seeded;deps['../Models/offerletter2ds'].Seed.updateOne=async q=>{seeded=true;calls.push(['seed-registry',q]);};
 vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/offerletter2ctlrds'),'utf8'),{require:n=>{assert.ok(deps[n],n);return deps[n];},module:{exports:{}},process:{env:{JWT_SECRET:'secret'}},Buffer,Date});
 return {calls,async call(route,body={},proof='grant'){const req={body,query:{},get:name=>name==='authorization'?'Bearer session':proof,ip:'127.0.0.1'},res={statusCode:200,status(value){this.statusCode=value;return this;},json(data){this.data=data;return this;}};let next=false;await guard(req,res,()=>{next=true;});if(next)await routes[route](req,res);return res;}};
}
const input={jobid:'JOB',applicationid:CANDIDATE,templateid:TEMPLATE,letterdate:'2026-12-11',joiningdate:'2027-01-01',salarymode:'CTC',ctc:12500};
test('both protected APIs reject absent, inactive, stale or other-user grants',async()=>{
 for(const settings of [{inactive:true},{oldRevision:true},{otherUser:true}]){const f=fixture(settings),r=await f.call('POST /generate',input);assert.equal(r.statusCode,403);assert.equal(r.data.code,'PAGE_ACCESS_REQUIRED');assert.ok(!f.calls.some(c=>c[0]==='candidate'));}
 const denied=await fixture({role:'Faculty'}).call('POST /generate',input);assert.equal(denied.statusCode,403);
 for(const proof of ['', 'invalid'])for(const route of ['GET /templates','POST /generate']){const r=await fixture().call(route,input,proof);assert.equal(r.statusCode,403);assert.equal(r.data.code,'PAGE_ACCESS_REQUIRED');}
});
test('seven provided templates seed once per institution without overwriting edits on repeat loads',async()=>{
 const f=fixture({unseeded:true});assert.equal((await f.call('GET /templates')).statusCode,200);assert.equal((await f.call('GET /templates')).statusCode,200);
 const seeds=f.calls.filter(call=>call[0]==='seed');assert.equal(seeds.length,1);assert.equal(seeds[0][1].length,7);assert.ok(seeds[0][1].every(op=>op.updateOne.filter.colid===42&&op.updateOne.update.$setOnInsert&&!op.updateOne.update.$set));
});
test('generator options also seed the seven supplied templates before querying active choices',async()=>{
 const f=fixture({unseeded:true});const res=await f.call('GET /options');assert.equal(res.statusCode,200);
 const seeds=f.calls.filter(call=>call[0]==='seed');assert.equal(seeds.length,1);assert.equal(seeds[0][1].length,7);assert.ok(Array.isArray(res.data.templates));
});
test('browser preflight permits the protected page header for both template and generator requests',()=>{
 const app=fs.readFileSync(require.resolve('../app.js'),'utf8');
 const middleware=app.match(/app\.use\((function\(req, res, next\) \{[\s\S]*?\n\})\);/)[1];
 const cors=vm.runInNewContext('('+middleware+')');
 for(const path of ['/api/v2/offer-letter-2/templates','/api/v2/offer-letter-2/options']){
  const headers={};let status;
  cors({method:'OPTIONS',url:path},{header:(key,value)=>{headers[key.toLowerCase()]=value;},sendStatus:value=>{status=value;}},()=>assert.fail('Preflight should terminate before authentication'));
  assert.equal(status,204);const allowed=headers['access-control-allow-headers'].toLowerCase().split(/,\s*/);
  for(const name of ['authorization','x-page-access-token','content-type'])assert.ok(allowed.includes(name),name);
 }
});
test('unlock uses configured password hashes and issues only a short-lived user/tenant-bound proof',async()=>{
 const f=fixture();assert.equal((await f.call('POST /unlock',{page:'generate',password:'wrong'})).statusCode,400);
 const r=await f.call('POST /unlock',{page:'templates',password:'Configured123'});assert.equal(r.data.token,'page-grant');const grant=f.calls.find(c=>c[0]==='grant');assert.equal(grant[1].colid,42);assert.equal(grant[1].user,'staff@test');assert.equal(grant[1].purpose,'offer-letter-2-access');assert.equal(grant[2].expiresIn,'15m');assert.equal(grant[1].password,undefined);
});
test('settings stores a salted hash, not the password, and password changes revoke old grants',async()=>{
 const f=fixture();const r=await f.call('POST /passwords/save',{password:'NewPassword123',active:'Yes'},'settings-grant');assert.equal(r.statusCode,200);const stored=f.calls.find(c=>c[0]==='password-create')[1];assert.equal(stored.password,undefined);assert.notEqual(stored.passwordhash,'NewPassword123');assert.equal(stored.colid,42);
 await f.call('POST /passwords/save',{id:ID,active:'No'},'settings-grant');assert.equal(f.calls.find(c=>c[0]==='password-update')[2].$inc.revision,1);
});
test('settings requires Pablo1803 and a separate settings grant for every settings endpoint',async()=>{
 const f=fixture();assert.equal((await f.call('POST /unlock',{page:'settings',password:'Configured123'})).statusCode,400);
 assert.equal((await f.call('POST /unlock',{page:'settings',password:'Pablo1803'})).statusCode,200);
 assert.equal(f.calls.find(c=>c[0]==='grant')[1].purpose,'access-password-settings');
 for(const route of ['GET /passwords','POST /passwords/save','POST /passwords/delete'])for(const token of ['', 'grant'])assert.equal((await f.call(route,{},token)).statusCode,403);
 assert.equal((await f.call('GET /passwords',{},'settings-grant')).statusCode,200);
 assert.equal((await f.call('GET /templates',{},'settings-grant')).statusCode,403);
});
test('CTC and Not mentioned never look up salary components or create/assign salary structures',async()=>{
 for(const mode of ['CTC','Not mentioned']){const f=fixture(),r=await f.call('POST /generate',{...input,salarymode:mode,structureid:STRUCTURE,colid:99});assert.equal(r.statusCode,200);assert.ok(!f.calls.some(c=>['structure','components'].includes(c[0])));assert.equal(f.calls.find(c=>c[0]==='candidate')[1].colid,42);if(mode==='CTC')assert.equal(r.data.summary.monthlyctc,12500);else assert.equal(r.data.summary,null);}
});
test('salary details reads only the selected scoped template and computes its CTC',async()=>{
 const f=fixture(),r=await f.call('POST /generate',{...input,salarymode:'Include salary details',structureid:STRUCTURE});assert.equal(r.statusCode,200);assert.equal(r.data.summary.monthlyctc,10500);const query=f.calls.find(c=>c[0]==='components')[1];assert.equal(query.colid,42);assert.equal(query.stuctureid,STRUCTURE);assert.match(r.data.html,/Annexure I/);
});

const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const logic=require('../services/hrAppraisalLogic');
const sections=logic.sections([{title:'Teaching',questions:[{question:'Explain contribution',type:'Description',maxscore:10},{question:'Delivery',type:'Rating',maxscore:10}]}]);
const answers=[{questionid:'0:0',value:'New lessons',selfscore:8,documents:[{name:'Plan',url:'https://files.test/plan.pdf'}]},{questionid:'0:1',value:4,selfscore:1}];
test('inclusive self appraisal windows use India date, validate calendar and missing configuration',()=>{
 assert.equal(logic.today(new Date('2026-12-11T18:30:00Z')),'2026-12-12');
 const c={startdate:'2026-12-12',enddate:'2026-12-13'};
 assert.doesNotThrow(()=>logic.open(c,new Date('2026-12-11T18:30:00Z')));
 assert.doesNotThrow(()=>logic.open(c,new Date('2026-12-13T18:29:59Z')));
 assert.throws(()=>logic.open(c,new Date('2026-12-13T18:30:00Z')),/closed/);
 assert.throws(()=>logic.open(null),/not activated/);
 for(const d of ['2026-02-30','2026-13-01','12/12/2026',''])assert.equal(logic.date(d),false);
 assert.throws(()=>logic.windowDates('2026-12-13','2026-12-12'));
});
test('questionnaire normalizes multiple question types and rejects incomplete or excessive scopes',()=>{
 assert.equal(sections[0].questions[1].maxscore,5);assert.equal(sections[0].questions[0].id,'0:0');
 for(const input of [[],[{title:'',questions:[]}],[{title:'X',questions:[{question:'Q',type:'Bad',maxscore:10}]}],[{title:'X',questions:[{question:'Q',type:'Text',maxscore:0}]}]])assert.throws(()=>logic.sections(input));
 assert.equal(logic.sections([{title:'Optional',questions:[{question:'Note',type:'Text',required:false,maxscore:1}]}])[0].questions[0].required,false);
});
test('drafts may be incomplete; submission requires responses and bounded per-question scores',()=>{
 assert.equal(logic.answers(sections,[],false)[0].selfscore,null);
 assert.equal(logic.answers(sections,answers,true)[1].selfscore,4);
 assert.throws(()=>logic.answers(sections,[],true),/required/);
 assert.throws(()=>logic.answers(sections,[...answers,answers[0]],true),/duplicate/);
 assert.throws(()=>logic.answers(sections,[{...answers[0],selfscore:11},answers[1]],true),/between/);
 assert.throws(()=>logic.answers(sections,[answers[0],{...answers[1],value:6}],true),/1 to 5/);
 assert.throws(()=>logic.answers(sections,[{...answers[0],value:['not scalar']},answers[1]],true),/valid response/);
 assert.throws(()=>logic.documents([{url:'javascript:alert(1)'}]));
});
test('review requires one evaluation per question and keeps comments/documents',()=>{
 const input=sections[0].questions.map(q=>({questionid:q.id,score:3,comments:' Reviewed ',documents:[]}));
 const result=logic.evaluation(sections,input);assert.equal(result[0].comments,'Reviewed');
 assert.throws(()=>logic.evaluation(sections,input.slice(1)));
 assert.throws(()=>logic.evaluation(sections,[input[0],input[0]]));
 assert.throws(()=>logic.evaluation(sections,[input[0],{...input[1],score:6}]));
});
const salary=[{_id:'s1',component:'Basic',amount:12345.67,type:'Earning',structure:'Monthly',structureid:'st'},{_id:'s2',component:'PF',amount:1000,type:'Deduction',structure:'Monthly',structureid:'st'}];
test('increments round every component including deductions and detect baseline drift',()=>{
 const c=logic.increase(salary,10);assert.equal(c[0].after,13580.24);assert.equal(c[1].after,1100);
 assert.equal(logic.baselineMatches(salary,c),true);assert.equal(logic.baselineMatches([...salary].reverse(),c),true);
 assert.equal(logic.baselineMatches([{...salary[0],amount:1},salary[1]],c),false);
 assert.equal(logic.baselineMatches(salary,c.slice(1)),false);
 for(const pct of [0,-1,'bad',Infinity,1001,''])assert.throws(()=>logic.percentage(pct));
 assert.throws(()=>logic.increase([],5),/No active/);
});
function fixture({role='Faculty',allow=true,excluded=false,purpose=false,managerCount=1,stage=0,status='Draft',final=false,pending=false,existingRequest=false,missingIncrementMatch=false}={}){
 const routes={},queries=[],notifications=[],saved=[],salaryWrites=[],increments=[],aiCalls=[];
 const actor={_id:'staff',colid:42,name:'Staff',email:'staff@test',role,institution:'College',department:'CS'};
 const manager={_id:'manager',colid:42,name:'Manager',email:'manager@test',role:'Principal'},approver={_id:'hr',name:'HR',email:'hr@test'};
 const cycle={_id:'cycle',colid:42,name:'Annual',academicyear:'2026',roles:[role],active:'Yes'};
 const config={_id:'config',revision:3,sections,startdate:'2000-01-01',enddate:'2099-01-01',approvers:[{userid:'hr',name:'HR',email:'hr@test',stage:'Role workflow'}]};
 let row={_id:'appraisal',colid:42,userid:'staff',cycleid:'cycle',name:'Staff',email:'staff@test',cyclename:'Annual',sections,answers,history:[],status,revision:2,step:stage,reviewers:[{userid:'staff',email:'staff@test',stage:'Manager'},...(final?[]:[{userid:'hr',email:'hr@test',stage:'Role workflow'}])],save:async function(){saved.push(this);}};
 const chain=value=>({select(){return this;},sort(){return this;},session(){return this;},lean:async()=>value,then(resolve,reject){return Promise.resolve(value).then(resolve,reject);}});
 const session={withTransaction:async fn=>{try{return await fn();}catch(e){salaryWrites.length=0;increments.length=0;throw e;}},endSession:async()=>{}};
 class Increment{constructor(values){Object.assign(this,{_id:'increment'},values);}async save(){increments.push(this);}static exists(q){queries.push(q);return chain(q.requestkey?existingRequest:pending);}}
 const deps={express:{Router:()=>({get:(p,f)=>routes['GET '+p]=f,post:(p,f)=>routes['POST '+p]=f})},mongoose:{isValidObjectId:x=>['cycle','appraisal','staff','hr'].includes(x),startSession:async()=>session},jsonwebtoken:{verify:()=>({user:actor.email,colid:42,...(purpose?{purpose:'other'}:{})})},
 '../Models/hrappraisalds':{Cycle:{findOne:q=>{queries.push(q);return chain(cycle);},updateOne:async()=>({matchedCount:1})},Config:{findOne:q=>{queries.push(q);return chain(config);},updateOne:async()=>({matchedCount:1})},Appraisal:{exists:()=>chain(status!=='Draft'),findOne:q=>{queries.push(q);return chain(row);},find:q=>{queries.push(q);return chain(q.status&&q.status!==row.status?[]:[row]);},updateOne:async(q,u)=>{queries.push(q);return {matchedCount:missingIncrementMatch?0:1};}},Increment},
 '../Models/user':{findOne:q=>{queries.push(q);return chain(q._id?actor:manager);},find:q=>{queries.push(q);return chain([approver]);}},
 '../Models/hrsalstructure':{find:q=>{queries.push(q);return chain(salary);},create:async(values,o)=>{assert.equal(o.session,session);salaryWrites.push(values[0]);return [{_id:'new'+salaryWrites.length}];}},'../Models/organizationhierarchyds':{find:q=>{queries.push(q);return chain(Array.from({length:managerCount},(_,i)=>({manageremail:i?'other@test':'manager@test'})));}},
 './aiimagefieldextractionctlrds':{generateStructuredText:async args=>{aiCalls.push(args);return {sections};}},'../services/hrAppraisalLogic':logic,'../services/hrAppraisalIncrement':{lock:async()=>{},activate:async()=>{}},'../services/linkedInstitutionSession':{actor:async()=>actor},'../Models/menuaccessds':{exists:async()=>allow},'../Models/userPageExclusion':{exists:async()=>excluded},'../services/additionalAccess':{hasPage:async()=>false},'../Models/userinboxnotification':{create:async value=>notifications.push(value)},
 multer:Object.assign(()=>({single:()=>()=>{}}),{memoryStorage:()=>({})})};
 vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/hrAppraisal'),'utf8'),{module:{exports:{}},require:n=>{if(!deps[n])throw Error('Unexpected '+n);return deps[n];},process:{env:{JWT_SECRET:'test'}},Date,Object,String,Number,Set,Map,Array,Error,RegExp,JSON});
 return {queries,notifications,saved,salaryWrites,increments,aiCalls,get row(){return row;},async call(path,body={},method='POST'){const req={body,query:{},params:{id:'appraisal'},get:()=> 'Bearer test'},res={code:200,status(n){this.code=n;return this;},sendStatus(n){this.code=n;return this;},set(){},json(data){this.data=data;return this;}};await routes[method+' '+path](req,res);return res;}};
}
test('submission snapshots manager-first workflow and scores, tenant comes from identity',async()=>{
 const f=fixture(),r=await f.call('/self',{cycleid:'cycle',revision:2,configrevision:3,answers,submit:true,colid:999});
 assert.equal(r.code,200,r.data?.message);assert.equal(f.row.status,'Manager review');assert.equal(f.row.currentreviewer,'manager@test');
 assert.deepEqual(Array.from(f.row.reviewers,r=>r.userid),['manager','hr']);assert.equal(f.row.selfscore,12);assert.equal(f.row.institution,'College');
 assert.ok(f.queries.every(q=>q.colid===42));assert.equal(f.notifications[0][0].recipient,'manager@test');
 assert.equal(f.row.history[0].questions[0].score,8);assert.equal(f.row.history[0].questions[0].comments,'Self response: New lessons');
});
test('missing or ambiguous manager, stale configuration and locked forms cannot submit',async()=>{
 for(const [options,body] of [[{managerCount:0},{}],[{managerCount:2},{}],[{}, {configrevision:2}],[{status:'Approved'},{}],[{}, {revision:1}]]){
  const f=fixture(options),r=await f.call('/self',{cycleid:'cycle',revision:2,configrevision:3,answers,submit:true,...body});
  assert.equal(r.code,400);assert.equal(f.saved.length,0);
 }
});
test('review preserves initial responses and records stage scores, next approver and final lock',async()=>{
 const review=sections[0].questions.map(q=>({questionid:q.id,score:3,comments:'Reviewed',documents:[]}));
 for(const final of [false,true]){
  const f=fixture({status:'Manager review',final}),original=JSON.stringify(f.row.answers),r=await f.call('/review/:id',{revision:2,decision:'Approve',questions:review});
  assert.equal(r.code,200,r.data?.message);assert.equal(JSON.stringify(f.row.answers),original);assert.equal(f.row.revisedscore,6);assert.equal(f.row.history[0].questions.length,2);
  assert.equal(f.row.status,final?'Approved':'Workflow review');assert.equal(f.row.currentreviewer,final?'':'hr@test');
 }
 const f=fixture({status:'Manager review'}),r=await f.call('/review/:id',{revision:2,decision:'Return',questions:review});assert.equal(r.code,200);assert.equal(f.row.status,'Returned');
});
test('page permissions, user exclusions, purpose tokens and student sessions are rejected',async()=>{
 for(const opts of [{allow:false},{excluded:true},{purpose:true},{role:'Student'}]){
  const f=fixture(opts),r=await f.call('/self',{cycleid:'cycle'});assert.notEqual(r.code,200);assert.equal(f.saved.length,0);
 }
});
test('unique indexes enforce one submission per employee/cycle/tenant and role configuration scope',()=>{
 const {Appraisal,Config,SalaryLock}=require('../Models/hrappraisalds');
 for(const [model,key] of [[Appraisal,{colid:1,cycleid:1,userid:1}],[Config,{colid:1,cycleid:1,role:1}],[SalaryLock,{colid:1,userid:1}]]){
  assert.ok(model.schema.indexes().some(([fields,opts])=>opts.unique&&JSON.stringify(fields)===JSON.stringify(key)));
 }
});
const incrementBody={ids:['appraisal'],percentage:10,effectivedate:'2099-01-01',requestkey:'unique-request',preview:[{appraisalid:'appraisal',revision:2,components:logic.increase(salary,10)}]};
test('increment confirmation stores every revised component as scheduled and links the approved appraisal',async()=>{
 const f=fixture({status:'Approved'}),r=await f.call('/increments',{...incrementBody,colid:999});
 assert.equal(r.code,200,r.data?.message);assert.equal(f.salaryWrites.length,2);assert.equal(f.salaryWrites[0].amount,13580.24);
 assert.equal(f.salaryWrites[1].amount,1100);assert.equal(f.salaryWrites[1].type,'Deduction');assert.equal(f.salaryWrites[1].level,'Scheduled');
 assert.ok(f.salaryWrites.every(s=>s.colid===42&&s.empid==='staff@test'&&s.appraisalIncrementId==='increment'));
 assert.equal(f.increments.length,1);assert.equal(f.increments[0].percentage,10);
 assert.ok(f.queries.some(q=>q.incrementid?.$exists===false&&q.revision===2));
});
test('stale salary preview, unapproved, existing pending increment and duplicate allocation cannot change salary',async()=>{
 for(const [opts,body]of [[{status:'Draft'},incrementBody],[{status:'Approved',pending:true},incrementBody],[{status:'Approved'},{...incrementBody,preview:[]}],[{status:'Approved'},{...incrementBody,percentage:20}],[{status:'Approved',missingIncrementMatch:true},incrementBody]]){
  const f=fixture(opts),r=await f.call('/increments',body);assert.equal(r.code,400);assert.equal(f.salaryWrites.length,0);assert.equal(f.increments.length,0);
 }
});
test('same request is idempotent and preview ordering does not affect computed results',async()=>{
 const repeated=fixture({status:'Approved',existingRequest:true}),r=await repeated.call('/increments',incrementBody);
 assert.equal(r.code,200);assert.match(r.data.message,/already recorded/);assert.equal(repeated.salaryWrites.length,0);
 const f=fixture({status:'Approved'}),reordered={...incrementBody,preview:[{...incrementBody.preview[0],components:[...incrementBody.preview[0].components].reverse()}]};
 assert.equal((await f.call('/increments',reordered)).code,200);assert.equal(f.salaryWrites.length,2);
});
test('AI generates validated draft sections for all four providers with authenticated institution and selected year/role',async()=>{
 for(const provider of ['Gemini','OpenAI','Claude','Ollama']){
  const f=fixture(),r=await f.call('/config/ai',{cycleid:'cycle',role:'Faculty',academicyear:'2026',provider,model:'chosen-model',prompt:'Focus on teaching',colid:999});
  assert.equal(r.code,200,r.data?.message);assert.equal(r.data.sections[0].questions[1].maxscore,5);assert.equal(f.aiCalls[0].colid,42);assert.equal(f.aiCalls[0].provider,provider);assert.equal(f.aiCalls[0].model,'chosen-model');
  assert.match(f.aiCalls[0].prompt,/Faculty/);assert.match(f.aiCalls[0].prompt,/Focus on teaching/);assert.equal(f.saved.length,0);
 }
});
test('AI rejects mismatched year, provider/model, excessive prompt and locked questionnaire before contacting provider',async()=>{
 const body={cycleid:'cycle',role:'Faculty',academicyear:'2026',provider:'Gemini',model:'model'};
 for(const [opts,patch]of [[{}, {academicyear:'2025'}],[{}, {provider:'Unknown'}],[{}, {model:''}],[{}, {prompt:'x'.repeat(6001)}],[{status:'Approved'},{}],[{allow:false},{}]]){
  const f=fixture(opts),r=await f.call('/config/ai',{...body,...patch});assert.notEqual(r.code,200);assert.equal(f.aiCalls.length,0);assert.equal(f.saved.length,0);
 }
});

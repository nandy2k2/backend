const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),logic=require('../services/noDues');
test('all four independent clearances are mandatory and any rejection blocks certificate readiness',()=>{
 const stages=Object.fromEntries(logic.stages.map(s=>[s,{status:'Approved'}]));assert.equal(logic.outcome(stages),'Approved');
 for(const s of logic.stages){assert.equal(logic.outcome({...stages,[s]:{status:'Pending'}}),'Pending');assert.equal(logic.outcome({...stages,[s]:{status:'Rejected'}}),'Rejected');}
});
test('fees retain separate outstanding and credit balances and exclude retired rows from totals',()=>{
 const rows=[{academicyear:'2026',semester:'1',amount:1000,paid:600,concession:100,balance:300},{academicyear:'2026',semester:'2',amount:500,paid:500,balance:0},{academicyear:'2026',semester:'1',amount:-50,paid:0,balance:-50},{amount:99999,balance:99999,feetransferretired:true}];
 const s=logic.feeSummary(rows);assert.equal(s.total.amount,1450);assert.equal(s.total.paid,1100);assert.equal(s.total.outstanding,300);assert.equal(s.total.credit,50);assert.equal(s.total.balance,250);assert.equal(s.total.items,3);assert.equal(s.semesters.length,2);
});
test('library and attendance summaries preserve source distinctions and Indian calendar overdue dates',()=>{
 const s=logic.librarySummary([{status:'Issued',duedate:'2026-12-13'},{status:'Issued',duedate:'2026-12-10'},{status:'Returned',fineamount:20},{status:'Unknown'}],new Date('2026-12-13T12:00:00Z'));
 assert.deepEqual(s,{transactions:4,issued:2,returned:1,overdue:1,fines:20,unknownstatus:1});
 const rows=logic.attendanceSummary([{source:'NEP LMS',coursecode:'C1',attendance:1},{source:'NEP LMS',coursecode:'C1',attendance:0},{source:'Integrated LMS',coursecode:'C1',attendance:1}]);assert.equal(rows.length,2);assert.equal(rows[0].percentage,50);assert.equal(rows[1].percentage,100);
});
test('rejection and clearance with pending source items require remarks',()=>{
 for(const [stage,summary]of [['fees',{total:{outstanding:1}}],['library',{issued:1}],['hostel',{active:1}],['hod',{openDisciplinary:1}]]){
  assert.throws(()=>logic.review(stage,'Approved','',summary));assert.doesNotThrow(()=>logic.review(stage,'Approved','Reviewed exception',summary));
 }
 assert.throws(()=>logic.review('fees','Rejected','',{}));assert.doesNotThrow(()=>logic.review('fees','Approved','',{total:{outstanding:0}}));assert.throws(()=>logic.review('other','Approved','',{}));
});
test('dynamic filters whitelist fields, fix tenant, include India date boundaries and reject injection',()=>{
 const q=logic.filters({academicyear:'2026',colid:999,filters:[{field:'feesstatus',values:['Approved']}],from:'2026-12-01',to:'2026-12-13'},42);
 assert.equal(q.colid,42);assert.deepEqual(q['stages.fees.status'],{$in:['Approved']});assert.equal(q.submittedat.$gte.toISOString(),'2026-11-30T18:30:00.000Z');assert.equal(q.submittedat.$lte.toISOString(),'2026-12-13T18:29:59.999Z');
 for(const b of [{academicyear:''},{academicyear:'2026',filters:[{field:'colid',values:['99']}]},{academicyear:'2026',filters:[{field:'email',values:[{$ne:''}]}]},{academicyear:'2026',from:'2026-02-30'},{academicyear:'2026',from:'2026-12-20',to:'2026-12-01'}])assert.throws(()=>logic.filters(b,42));
});
function fixture({role='All',exists=true,status='Pending',own=true,allowed=true,excluded=false,conflict=false,scope=42,department='fees',pending=false}={}){
 const routes={},queries=[],writes=[],notices=[];
 const actor={_id:role==='Student'?'student':'staff',colid:42,name:'Actor',email:'actor@test',regno:'R1',academicyear:'2026',role};
 let row=exists?{_id:'app',colid:42,studentid:own?'student':'other',student:'Student One',email:'student@test',regno:'R1',academicyear:'2026',status,attempt:1,revision:2,stages:Object.fromEntries(logic.stages.map(s=>[s,{status:status==='Approved'?'Approved':'Pending',reviewer:'Reviewer',date:new Date()}])),history:[{event:'Submitted',attempt:1}],certificate:{}}:null;
 const chain=value=>({select(){return this;},sort(){return this;},lean:async()=>value,then:(resolve,reject)=>Promise.resolve(value).then(resolve,reject)});
 const read=q=>{queries.push(q);if(!row||q.colid!==row.colid||q._id&&q._id!==row._id||q.studentid&&String(q.studentid)!==String(row.studentid))return null;return row;};
 const set=(object,path,value)=>{const keys=path.split('.');let current=object;for(const k of keys.slice(0,-1))current=current[k]??={};current[keys.at(-1)]=value;};
 const App={
  findOne:q=>chain(read(q)),find:q=>{queries.push(q);return chain(row?[row]:[]);},distinct:async()=>['2026'],
  create:async values=>{row={_id:'app',attempt:1,revision:0,...values};writes.push(values);return {toObject:()=>row};},
  findOneAndUpdate(q,u){queries.push(q);if(conflict||!row||q.colid!==42||q.revision!==row.revision||q.status&&q.status!==row.status)return chain(null);if(q['certificate.number']&&row.certificate.number)return chain(null);
   for(const [k,v]of Object.entries(u.$set||{}))set(row,k,v);for(const [k,v]of Object.entries(u.$inc||{}))row[k]=(row[k]||0)+v;for(const [k,v]of Object.entries(u.$push||{}))(row[k]??=[]).push(v);writes.push(u);return chain(row);},
  aggregate:async pipeline=>{queries.push(pipeline[0].$match);return [{rows:row?[row]:[],count:[{total:row?1:0}],summary:[],stages:[]}];},
  countDocuments:async q=>{queries.push(q);return row?1:0;},deleteMany:async q=>{writes.push(q);return {deletedCount:1};}
 };
 const deps={express:{Router:()=>({get:(p,f)=>routes['GET '+p]=f,post:(p,f)=>routes['POST '+p]=f})},mongoose:{isValidObjectId:v=>['app','student','other','staff'].includes(v)},jsonwebtoken:{verify:()=>({user:actor.email,colid:scope})},
 '../Models/noduesapplicationds':App,'../Models/user':{findOne:q=>{queries.push(q);return chain(actor);},countDocuments:async()=>1},
 '../services/noDues':logic,'../services/noDuesDetails':async(r,s)=>({rows:[],summary:s==='fees'?{total:{outstanding:pending?100:0}}:s==='library'?{issued:pending?1:0}:s==='hostel'?{active:pending?1:0}:{openDisciplinary:pending?1:0}}),
 '../services/linkedInstitutionSession':{actor:async()=>({...actor,colid:scope,authenticationcolid:42})},
 '../Models/userPageExclusion':{exists:async()=>excluded},'../Models/menuaccessds':{exists:async q=>allowed&&q.path==='/no-dues-'+department},'../services/additionalAccess':{hasPage:async()=>false},
 '../Models/ledgerstud':{distinct:async()=>['2026']},'../Models/nepclassenrollmentds':{distinct:async()=>['2026']},'../Models/mprograms':{distinct:async()=>['2026']},
 '../Models/userinboxnotification':{create:async v=>notices.push(v)},'../Models/insdetails':{findOne:q=>{queries.push(q);return chain({institutionname:'College',address:'Campus',logolink:'https://files.test/logo.png'});}}
 };
 const module={exports:{}};vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/noDues'),'utf8'),{module,require:n=>{if(!deps[n])throw Error('Missing '+n);return deps[n];},process:{env:{JWT_SECRET:'test'}},Date,String,Number,RegExp,Set,Object,Array,Error});
 return {queries,writes,notices,get row(){return row;},async call(path,body={},method='POST',query={}){const res={code:200,status(n){this.code=n;return this;},sendStatus(n){this.code=n;return this;},set(){},json(value){this.data=value;return this;}};await routes[method+' '+path]({body,query,params:{id:'app'},get:()=> 'Bearer mock'},res);return res;}};
}
test('student requests are self-scoped, initialize all departments, and prevent duplicate pending applications',async()=>{
 const f=fixture({role:'Student',exists:false}),r=await f.call('/request',{academicyear:'2026',studentid:'other',colid:999,reason:'Graduating'});
 assert.equal(r.code,200,r.data?.message);assert.equal(f.row.studentid,'student');assert.equal(f.row.colid,42);assert.ok(logic.stages.every(s=>f.row.stages[s].status==='Pending'));
 const duplicate=await f.call('/request',{academicyear:'2026'});assert.equal(duplicate.code,409);assert.equal(f.writes.length,1);
});
test('resubmission resets all stages while preserving prior decisions in history',async()=>{
 const f=fixture({role:'Student',status:'Rejected'});f.row.history.push({event:'Reviewed',decision:'Rejected'});f.row.stages.fees.status='Approved';
 const r=await f.call('/request',{academicyear:'2026',id:'app',revision:2,reason:'Resolved'});
 assert.equal(r.code,200,r.data?.message);assert.equal(f.row.attempt,2);assert.equal(f.row.history.length,3);assert.ok(logic.stages.every(s=>f.row.stages[s].status==='Pending'));
});
test('department reviews save reviewer snapshot without changing source models and final approval gates readiness',async()=>{
 const f=fixture();for(const stage of logic.stages){const r=await f.call('/review/:id',{stage,status:'Approved',comments:'Checked',revision:f.row.revision});assert.equal(r.code,200,r.data?.message);}
 assert.equal(f.row.status,'Approved');assert.equal(f.row.history.filter(h=>h.event==='Reviewed').length,4);assert.equal(f.notices.length,4);
 assert.ok(f.writes.every(w=>!w.$set||Object.keys(w.$set).every(k=>k==='status'||k.startsWith('stages.'))));
 const repeated=await f.call('/review/:id',{stage:'fees',status:'Approved',revision:f.row.revision});assert.equal(repeated.code,409);
});
test('review permissions, students, wrong stages and stale revisions block approval',async()=>{
 for(const [opts,body]of [[{role:'Student'},{}],[{role:'Finance',allowed:false},{}],[{role:'Finance',excluded:true},{}],[{role:'Finance',department:'fees'},{stage:'library'}],[{conflict:true},{}],[{}, {revision:1}]]){
  const f=fixture(opts),r=await f.call('/review/:id',{stage:'fees',status:'Approved',comments:'Checked',revision:2,...body});assert.notEqual(r.code,200);assert.equal(f.writes.length,0);
 }
});
test('outstanding source items require review comments and rejection is recorded',async()=>{
 const f=fixture({pending:true});assert.equal((await f.call('/review/:id',{stage:'fees',status:'Approved',revision:2})).code,400);
 const r=await f.call('/review/:id',{stage:'fees',status:'Rejected',comments:'Fees unpaid',revision:2});assert.equal(r.code,200);assert.equal(f.row.status,'Rejected');assert.equal(f.row.stages.fees.summary.total.outstanding,100);
});
test('student certificates require ownership and all approvals; generation is idempotent and institution-branded',async()=>{
 for(const opts of [{role:'Student',status:'Pending'},{role:'Student',status:'Approved',own:false}]){const f=fixture(opts),r=await f.call('/student-certificate/:id',{});assert.notEqual(r.code,200);assert.equal(f.writes.length,0);}
 const f=fixture({role:'Student',status:'Approved'}),r=await f.call('/student-certificate/:id',{});assert.equal(r.code,200,r.data?.message);assert.equal(r.data.certificate.institutionname,'College');assert.match(r.data.certificate.number,/NDC-42-2026-/);
 await f.call('/student-certificate/:id',{});assert.equal(f.writes.length,1);
});
test('search is institution/year scoped and independent of actor role; tabs preserve dynamic filters',async()=>{
 const f=fixture(),r=await f.call('/search',{stage:'fees',academicyear:'2026',tab:'Completed',filters:[{field:'feesstatus',values:['Pending']}],colid:999});
 assert.equal(r.code,200);const q=f.queries.find(v=>v.academicyear&&v.$and);assert.equal(q.colid,42);assert.equal(q.role,undefined);assert.deepEqual(Array.from(q['stages.fees.status'].$in),['Pending']);assert.deepEqual(Array.from(q.$and[0]['stages.fees.status'].$in),['Approved','Rejected']);
});
test('unique database index prevents concurrent duplicate student/year requests',()=>{
 const Model=require('../Models/noduesapplicationds');assert.ok(Model.schema.indexes().some(([k,o])=>o.unique&&JSON.stringify(k)===JSON.stringify({colid:1,studentid:1,academicyear:1})));
});
test('department source reads are always tenant/student scoped and never update existing modules',async()=>{
 const queries=[],chain=value=>({select(){return this;},sort(){return this;},lean:async()=>value}),models={};
 for(const name of ['ledgerstud','libraryissueds','hostelbedassignmentmapds','user','nepclassenrollmentds','disciplinaryactionds','attendance','attendancenew','neplmsattendanceds']){
  models['../Models/'+name]={find:q=>{queries.push({name,q});return chain([]);},findOne:q=>{queries.push({name,q});return chain(null);}};
 }
 const module={exports:{}};vm.runInNewContext(fs.readFileSync(require.resolve('../services/noDuesDetails'),'utf8'),{module,require:n=>n==='./noDues'?logic:models[n],Promise,Object,Date});
 for(const s of logic.stages)await module.exports({colid:42,studentid:'student',regno:'R1',email:'student@test'},s);
 assert.ok(queries.length>=9);assert.ok(queries.every(({q})=>q.colid===42));assert.equal(queries.find(r=>r.name==='ledgerstud').q.regno,'R1');assert.equal(queries.find(r=>r.name==='libraryissueds').q.regno,'R1');
 assert.equal(queries.find(r=>r.name==='user').q._id,'student');assert.equal(queries.find(r=>r.name==='hostelbedassignmentmapds').q.$or[0].studentid,'student');
});

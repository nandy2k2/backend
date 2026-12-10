const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {datasets,tools,lookup,summary,financialSummary,leadStatus,campaignPerformance,queryFor}=require('../services/aiHelpOperationalTools');
const knowledge=require('../services/aiHelpKnowledge');
const Lead=require('../Models/crm2ds').Lead,User=require('../Models/user');
const chain=rows=>({select(){return this;},sort(){return this;},skip(){return this;},limit(){return this;},maxTimeMS(){return this;},lean:async()=>rows});
const admin={colid:42,context:{verified:true,adminScope:true,email:'admin@test',role:'All'}};
test('current menu catalogue includes modern reports and dynamic Purchase 2 pages with real relative links',()=>{
 assert.ok(knowledge.pages.length>600);
 for(const route of ['/conduct-exam-daba-report-new-2a','/purchase2-vendor-comparison','/purchase2-po-assignment','/admissioncancellation','/crm2-admin-dashboard']){
  assert.ok(knowledge.pages.some(p=>p.path===route),route);
 }
 const app=fs.readFileSync(path.resolve(__dirname,'../../ep3-main/src/App.js'),'utf8');
 for(const workflow of Object.values(knowledge.workflows))for(const route of workflow.paths)assert.ok(app.includes(`path="${route}"`),route);
 assert.ok(knowledge.pages.filter(p=>p.group==='Fees').length>=76);
 assert.ok(knowledge.pages.filter(p=>p.group==='Purchase 2').length>=53);
 assert.ok(knowledge.searchPages({query:'Daba report 2a'}).some(p=>p.path==='/conduct-exam-daba-report-new-2a'));
 assert.ok(knowledge.workflows.admission_cancellation.steps.some(s=>s.includes('NOT an undo')));
});
test('financial totals aggregate all rows and exclude cancelled refunds without mixing paise and rupees',async t=>{
 const Payment=require('../Models/standaloneFeeRefundds').Payment;let pipeline;
 t.mock.method(Payment,'aggregate',p=>{pipeline=p;return {option:async()=>[{totals:[{count:10,amountPaise:123400}],groups:[]}]};});
 const result=await financialSummary({...admin,dataset:'refund_payments'});assert.equal(result.totals.amountPaise,123400);assert.ok(pipeline[0].$match.$and.some(q=>q.cancelled?.$ne===true));assert.ok(pipeline[1].$facet.totals[0].$group.amountPaise.$sum);assert.match(result.note,/division by 100/);
});
test('lead status normalizes phone and refuses to choose among ambiguous matches',async t=>{
 let query;t.mock.method(Lead,'find',q=>{query=q;return chain([{_id:'1',name:'Same'},{_id:'2',name:'Same'}]);});t.mock.method(Lead,'countDocuments',()=>({maxTimeMS:async()=>2}));
 const result=await leadStatus({...admin,phone:'+91 90000-00000'});assert.ok(query.$and.some(q=>q.phonekey==='919000000000'));assert.equal(result.total,2);assert.equal(result.related,undefined);assert.match(result.note,/Multiple leads/);
});
test('date-only policy filters retain complete boundary dates',async()=>{const {query}=await queryFor(datasets.late_fee_policy,{...admin,datefield:'startdate',from:'2026-12-01',to:'2026-12-31'});assert.equal(query.$and.at(-1).startdate.$gte,'2026-12-01');assert.equal(query.$and.at(-1).startdate.$lte,'2026-12-31');});
test('campaign performance uses trackable sent Email denominator and never returns tracking tokens',async t=>{
 const Delivery=require('../Models/crm2campaignds').Delivery;let pipeline;
 t.mock.method(Delivery,'aggregate',p=>{pipeline=p;return {option:async()=>[{_id:null,total:20,sent:16,failed:2,unknown:2,trackable:10,opened:5,clicked:2}]};});
 const result=await campaignPerformance(admin);assert.equal(result.ctr,20);assert.equal(result.openRate,50);assert.equal(result.token,undefined);assert.equal(result._id,undefined);assert.ok(JSON.stringify(pipeline[1].$group.trackable).includes('Email'));
});
test('all standard lookup projections use real model fields and never credentials or upload bodies',()=>{
 for(const [key,d]of Object.entries(datasets)){
  if(d.file.startsWith('@'))continue;
  const source=require('../Models/'+d.file),M=d.exportName?source[d.exportName]:source;
  for(const field of d.fields){assert.ok(M.schema.path(field),`${key}.${field}`);assert.ok(!/password|secret|apikey|otp|token|documents|messages|authenticator/i.test(field),`${key}.${field}`);}
 }
 assert.ok(tools.every(t=>!/^delete|send|approve|reactivate/.test(t.name)));
});
test('read-only filters force institution, reject operators/secrets/arbitrary datasets and require verified context',async()=>{
 await assert.rejects(()=>lookup({...admin,dataset:'crm2_leads',filters:{colid:99}}),/Unsupported filter/);
 await assert.rejects(()=>lookup({...admin,dataset:'crm2_leads',filters:{password:'x'}}),/Unsupported filter/);
 await assert.rejects(()=>lookup({...admin,dataset:'crm2_leads',filters:{name:{$ne:''}}}),/scalar/);
 await assert.rejects(()=>lookup({...admin,dataset:'__proto__'}),/available dataset/);
 await assert.rejects(()=>lookup({colid:42,dataset:'crm2_leads',context:{adminScope:true}}),/Verified/);
 const {query}=await queryFor(datasets.crm2_leads,{...admin,filters:{pipeline:'New'}});assert.equal(query.$and[0].colid,42);
});
test('non-admin lead queries retain counselor scope despite attempted filter override',async()=>{
 const {query}=await queryFor(datasets.crm2_leads,{colid:42,context:{verified:true,email:'me@test',role:'Counselor'},filters:{counselloremail:'other@test'}});
 assert.equal(query.$and[1].$or[0].counselloremail,'me@test');assert.equal(query.$and[2].counselloremail,'other@test');
 await assert.rejects(()=>queryFor(datasets.purchase_po_items,{colid:42,context:{verified:true,email:'me@test',role:'Faculty'}}),/administrator/);
});
test('student cancellation lookups match colid/regno and preserve duplicate students',async t=>{
 const calls=[];t.mock.method(User,'find',query=>{calls.push(query);return chain([{_id:'one',regno:'R1',name:'A',status:0},{_id:'two',regno:'R1',name:'B',status:0}]);});
 t.mock.method(User,'countDocuments',()=>({maxTimeMS:async()=>2}));
 const result=await lookup({...admin,dataset:'students',filters:{regno:'R1'}});assert.equal(result.rows.length,2);assert.ok(calls[0].$and.some(q=>q.regno==='R1'));assert.ok(calls[0].$and.some(q=>q.role==='Student'));
});
test('student marks are restricted to own regno and Approved Internal results',async()=>{
 const {query}=await queryFor(datasets.internal_marks,{colid:42,context:{verified:true,role:'Student',email:'student@test',regno:'SELF'},filters:{regno:'OTHER'}});
 assert.deepEqual(query.$and[1],{regno:'SELF',approvalstatus:'Approved',scoretype:'Internal'});
});
test('live lookup returns full count with bounded samples; summary groups all scoped rows',async t=>{
 let query,limit,offset,projection;
 t.mock.method(Lead,'find',q=>{query=q;const c=chain([{_id:'id',pipeline:'New'}]);c.select=p=>{projection=p;return c;};c.limit=n=>{limit=n;return c;};c.skip=n=>{offset=n;return c;};return c;});
 t.mock.method(Lead,'countDocuments',()=>({maxTimeMS:async()=>150}));
 const result=await lookup({...admin,dataset:'crm2_leads',limit:500,offset:0});assert.equal(result.total,150);assert.equal(result.hasMore,true);assert.equal(limit,50);assert.equal(offset,0);assert.ok(!projection.includes('password'));assert.equal(query.$and[0].colid,42);
 let pipeline;t.mock.method(Lead,'aggregate',p=>{pipeline=p;return {option:async()=>[{_id:'New',count:150}]};});
 const counts=await summary({...admin,dataset:'crm2_leads',groupby:'pipeline'});assert.equal(counts.groups[0].count,150);assert.equal(pipeline[0].$match.$and[0].colid,42);
});
test('campaign delivery scope requires campaign ownership, queue scope requires assigned levels',async t=>{
 const Campaign=require('../Models/crm2campaignds').Campaign,Level=require('../Models/crm2campusqueuelevel');
 t.mock.method(Campaign,'find',query=>{assert.equal(query.owner,'me@test');return {distinct:async()=>['campaign1']};});
 t.mock.method(Level,'find',query=>{assert.equal(query.campuscounseloremail,'me@test');return {distinct:async()=>['level1']};});
 const args={colid:42,context:{verified:true,email:'me@test',role:'Counselor'}};
 assert.deepEqual((await queryFor(datasets.campaign_deliveries,args)).query.$and[1],{campaign:{$in:['campaign1']}});
 assert.deepEqual((await queryFor(datasets.queue_tokens,args)).query.$and[1],{levelid:{$in:['level1']}});
});

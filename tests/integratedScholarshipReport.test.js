const test=require('node:test'),assert=require('node:assert/strict');
const {scholarshipTerms,calculateAdjustment}=require('../controllers/adhocscholarshipctlrds')._test;
const adhoc=require('../services/adhocScholarshipReport');
const integrated=require('../services/integratedScholarshipReport');
test('percentage is validated and recomputed from full fee amount, not the supplied concession or balance',()=>{
 const terms=scholarshipTerms({scholarshipname:'Merit',valuetype:'Percentage',percentage:'12.5'});
 assert.equal(calculateAdjustment({amount:10001,paid:1000},99999,terms).concession,1250.13);
 assert.equal(calculateAdjustment({amount:10001,paid:1000},0,terms).balance,7750.87);
 assert.throws(()=>calculateAdjustment({amount:1000,paid:900},0,{...terms,percentage:20}),/between 0 and 100/);
 for(const percentage of ['',null,-1,101,'bad'])assert.throws(()=>scholarshipTerms({scholarshipname:'Merit',valuetype:'Percentage',percentage}));
 assert.throws(()=>scholarshipTerms({scholarshipname:'',valuetype:'Amount'}));
 assert.equal(scholarshipTerms().valuetype,'Amount');
});
test('ad-hoc report displays saved name and percentage with legacy fallback',()=>{
 const rows=adhoc.buildRows([{_id:'1',regno:'R1',newconcession:200,scholarshipname:'Merit',valuetype:'Percentage',percentage:20},{_id:'2',regno:'R2',newconcession:50}]);
 assert.equal(rows[0].scholarshipname,'Ad-hoc scholarship');
 assert.equal(rows.find(row=>row.regno==='R1').percentage,20);
 assert.equal(rows.find(row=>row.regno==='R1').valuetype,'Percentage');
});
const context={ledgers:[{_id:'credit',regno:'R1',admissionyear:'2025',institution:'College',reference:'Ref',careofname:'Sponsor'}],users:[{role:'Student',regno:'R1',name:'Student',programcode:'P',program:'Program'}]};
const application={_id:'app',regno:'R1',ledgerid:'credit',sourceledgerid:'fee',scholarshipid:'master',scholarship:'Original name',academicyear:'2026',programcode:'P',semester:'1',sourcefeeitem:'Tuition',amount:750,base:10000,source:'Confirm admission',valuetype:'Percentage',percentage:10,ruleamount:1000};
test('master application uses saved percentage and actual editable award, not current master or negative ledger item',()=>{
 const [row]=integrated.masterRows([application],[{_id:'master',type:'Percentage',value:80,scholarship:'Changed'}],context);
 assert.equal(row.scholarshipamount,750);assert.equal(row.percentage,10);assert.equal(row.scholarshipname,'Original name');assert.equal(row.feeitem,'Tuition');assert.equal(row.reference,'Ref');assert.equal(row.careofname,'Sponsor');assert.equal(row.source,'Confirm admission');assert.equal(row.ruleamount,1000);assert.equal(row.admissionyear,'2025');assert.equal(row._id,'master:app');
});
test('legacy awards reference master, deleted master stays blank rather than fabricating percentage',()=>{
 const legacy={...application,valuetype:undefined,percentage:undefined};
 const [row]=integrated.masterRows([legacy],[{_id:'master',type:'Percentage',value:15}],context);
 assert.equal(row.percentage,15);assert.match(row.ruleorigin,/legacy/);
 assert.equal(integrated.masterRows([legacy],[],context)[0].valuetype,'');
});
test('integrated filters include source and scholarship basis; invalid columns are rejected',()=>{
 const rows=integrated.masterRows([application],[],context);
 assert.equal(integrated.filterRows(rows,{academicyear:'2026',filters:[{field:'source',values:['Confirm admission']}]}).length,1);
 assert.equal(integrated.filterRows(rows,{academicyear:'2026',filters:[{field:'source',values:['Ad-hoc']}]}).length,0);
 assert.throws(()=>integrated.filterRows(rows,{academicyear:'2026',filters:[{field:'colid',values:['42']}]}));
});
test('integrated loading scopes every master, application, credit and profile lookup to the authenticated institution',async()=>{
 const fs=require('node:fs'),vm=require('node:vm'),queries=[];
 const model=rows=>({find:query=>{queries.push(query);return {sort(){return this;},select(){return this;},lean:async()=>rows};}});
 const deps={'./adhocScholarshipReport':{...adhoc,load:async colid=>{queries.push({colid});return [{_id:'old',regno:'R0',scholarshipamount:20}];}},'../Models/admissionscholarshipapplicationds':model([application]),'../Models/admissionscholarshipds':model([]),'../Models/ledgerstud':model(context.ledgers),'../Models/user':model(context.users),'../Models/mprograms':model([]),'../Models/academicmasterinstitutionds':model([]),'../Models/semestermasterds':model([])};
 const module={exports:{}};vm.runInNewContext(fs.readFileSync(require.resolve('../services/integratedScholarshipReport'),'utf8'),{module,require:name=>deps[name],String,Number,Object,Set,Map,Error});
 const rows=await module.exports.load(42);assert.equal(rows.length,2);assert.equal(new Set(rows.map(row=>row._id)).size,2);assert.equal(rows.reduce((sum,row)=>sum+row.scholarshipamount,0),770);assert.ok(queries.every(query=>query.colid===42));
});

const {test}=require('node:test'),assert=require('node:assert/strict'),logic=require('./budget2');
const chain=ids=>ids.map(userid=>({title:'Approval',approvers:[{userid,name:userid,email:userid+'@example.invalid'}]}));
test('institution levels complete before university levels; only final university approval completes the line',()=>{
 let line={status:'Pending',stage:'Institution',step:0,institutionLevels:chain(['i1','i2']),universityLevels:chain(['u1','u2'])};
 assert.throws(()=>logic.decision(line,'u1','University','Approved'),/not awaiting/);
 Object.assign(line,logic.decision(line,'i1','Institution','Approved'));assert.equal(line.step,1);assert.equal(line.stage,'Institution');
 Object.assign(line,logic.decision(line,'i2','Institution','Approved'));assert.equal(line.stage,'University');assert.equal(line.status,'Pending');assert.equal(line.step,0);
 Object.assign(line,logic.decision(line,'u1','University','Approved'));assert.equal(line.step,1);
 Object.assign(line,logic.decision(line,'u2','University','Approved'));assert.equal(line.status,'Approved');assert.equal(line.stage,'Approved');assert.throws(()=>logic.decision(line,'u2','University','Approved'),/not awaiting/);
});
test('rejection ends that attempt and self/inactive/missing approval routes fail closed',()=>{
 const line={status:'Pending',stage:'Institution',step:0,institutionLevels:chain(['i1']),universityLevels:chain(['u1'])};assert.equal(logic.decision(line,'i1','Institution','Rejected').status,'Rejected');assert.equal(logic.editAllowed(line),true);assert.equal(logic.editAllowed({...line,status:'Approved'}),true);assert.equal(logic.editAllowed({...line,status:'Approved',editPermit:'permit'}),false);assert.equal(logic.canReview({...line,editPermit:'permit'},'i1','Institution'),false);
 assert.throws(()=>logic.levels(null,[]),/active approval/);assert.throws(()=>logic.levels({active:'Yes',levels:chain(['a'])},[{_id:'a',role:'All',status:1}],'a'),/requester/);assert.throws(()=>logic.levels({active:'Yes',levels:chain(['a'])},[{_id:'a',role:'All',status:0}]),/unavailable/);
});
test('currency, files and dynamic filters reject invalid values',()=>{
 for(const value of [0,-1,'',NaN,Infinity,'1.001',{},'abc'])assert.throws(()=>logic.amount(value));assert.equal(logic.amount('1500.25'),1500.25);assert.equal(logic.date('2026-02-30'),false);assert.equal(logic.date('2026-04-01'),true);
 assert.throws(()=>logic.documents([{url:'javascript:alert(1)'}]),/Invalid/);assert.throws(()=>logic.comment({comment:''},true),/reason/);assert.throws(()=>logic.filters([], [{field:'$where',values:['x']}]),/Invalid filter/);
});
test('analysis retains the previous approved value and hierarchical totals are exact',()=>{
 const row={_id:'request',revision:4,institution:'College A',lines:[{_id:'line1',category:'Equipment',subcategory:'Lab',amount:1500,approvedAmount:1000,status:'Pending'},{_id:'line2',category:'Equipment',subcategory:'IT',amount:2000,approvedAmount:null,status:'Pending'}]};const lines=logic.flatten(row);assert.equal(logic.summary(lines).approved,1000);assert.equal(logic.summary(lines).requested,3500);assert.deepEqual(logic.group(lines,'category'),[{name:'Equipment',amount:3500,count:2}]);
});

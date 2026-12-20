const test=require('node:test'),assert=require('node:assert/strict');
const {buildDashboard2}=require('./crm2AdminDashboard2');
const year='2025-26';
const leads=[
  {_id:'L1',name:'A',email:'a@x',counsellorname:'Cara',source:'Web',publisher:'Pub1',programsinterested:[{academicyear:year,program:'MCA',programcode:'MCA'}],admitted:'Yes'},
  {_id:'L2',name:'B',email:'b@x',counsellorname:'',source:'',programsinterested:[{academicyear:year,program:'MBA',programcode:'MBA'},{academicyear:'2024-25',program:'BBA',programcode:'BBA'}]},
  {_id:'L3',name:'C',email:'dup@x',academicyear:year,program:'MCA',programcode:'MCA'},
  {_id:'L4',name:'D',email:'dup@x'}
];
const assignments=[{leadid:'L1',program:'MCA',programcode:'MCA',admitted:'Yes'}];
const applications=[
  {crmleadid:'L1',programcode:'MCA',programapplied:'MCA',applicationstatus:'Submitted',paymentstatus:'Paid',enrollmentstatus:'Enrolled'},
  {email:'B@X',programcode:'MBA',programapplied:'MBA',applicationstatus:'Draft'},
  {email:'b@x',programcode:'MCA',applicationstatus:'Submitted'},
  {email:'dup@x',programcode:'MCA'},
  {email:'nobody@x',programcode:'MCA'}
];
test('funnel, per-program application status, admitted codes and programs with capacity',()=>{
  const d=buildDashboard2({year,leads,assignments,applications,programs:[{program:'MCA',programcode:'MCA'}],capacities:[{programcode:'MCA',capacity:60},{programcode:'MBA',program:'MBA',capacity:0}]});
  assert.deepEqual(d.funnel.map(s=>[s.key,s.value]),[['leads',4],['started',2],['submitted',2],['paid',1],['enrolled',1],['admitted',1]]);
  assert.equal(d.unmatchedApplications,2);
  const l1=d.leads.find(l=>l._id==='L1'),l2=d.leads.find(l=>l._id==='L2'),l3=d.leads.find(l=>l._id==='L3');
  assert.deepEqual(l1.apps.MCA,{started:true,submitted:true,paid:true,enrolled:true});assert.deepEqual(l1.admittedcodes,['MCA']);
  assert.deepEqual(l2.codes.sort(),['MBA','MCA']);assert.deepEqual(l2.apps.MBA,{started:true,submitted:false,paid:false,enrolled:false});assert.equal(l2.apps.MCA.submitted,true);
  assert.deepEqual(l3.codes,['MCA']);assert.equal(l3.stages.started,false);
  assert.deepEqual(d.programs,[{programcode:'MBA',program:'MBA',capacity:0},{programcode:'MCA',program:'MCA',capacity:60}]);
});

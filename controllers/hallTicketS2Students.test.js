const {test}=require('node:test'),assert=require('node:assert/strict');
const Roll=require('../Models/conductexamrollds'),controller=require('./conductexamhallticketctlrds');
test('S2 student list bypasses eligibility flags but retains tenant and selected filters; other variants retain eligibility',async()=>{
 const original=Roll.find;let query;
 try{
  Roll.find=value=>{query=value;return {sort(){return this;},lean:async()=>[{regno:'R1',academicyear:'2026-27',examcode:'E1',course:'Practical',fees:'No',atkt:'No',attendance:'Absent'},{regno:'R1',academicyear:'2026-27',examcode:'E1',course:'Theory'}]};};
  const req={query:{colid:30,academicyear:'2026-27',examcode:'E1',programcode:'P1',variant:'s2'}},res={status(){return this;},json(data){this.data=data;}};
  await controller.getEligibleStudents(req,res);assert.deepEqual(query,{colid:30,academicyear:'2026-27',examcode:'E1',programcode:'P1'});assert.equal(res.data.data.length,1);assert.equal(res.data.data[0].coursecount,2);
  req.query.variant='s1';await controller.getEligibleStudents(req,res);assert(query.fees.$in);assert(query.atkt.$in);assert(query.$and.length);
 }finally{Roll.find=original;}
});

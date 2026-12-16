const {test}=require('node:test');
const assert=require('node:assert/strict');
const {apply}=require('./partialFeePaid');
test('partial payment scope preserves tenant and filters, excluding unpaid, settled and retired entries',()=>{
  assert.deepEqual(apply({colid:30,academicyear:'2026-27'}),{colid:30,academicyear:'2026-27',paid:{$gt:0},balance:{$gt:0},feetransferretired:{$ne:true}});
});

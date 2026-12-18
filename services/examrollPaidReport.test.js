const {test}=require('node:test');
const assert=require('node:assert/strict');
const {query,bucket,summarize}=require('./examrollPaidReport');
test('filters cannot override institution and contains is literal',()=>{
  assert.throws(()=>query(30,[{field:'colid',operator:'equals',value:'31'}]));
  assert.throws(()=>query(30,[{field:'email',operator:'$where',value:'x'}]));
  const result=query(30,[{field:'student',operator:'contains',value:'a.*'},{field:'semester',operator:'in',value:['1','2']}]);
  assert.equal(result.colid,30);assert.equal(result.$and[0].student.$regex,'a\\.\\*');
  assert.deepEqual(result.$and[1],{semester:{$in:['1','2']}});
});
test('payment classification uses payment status not eligibility fees flag',()=>{
  for(const status of ['Paid','Waived',' paid '])assert.equal(bucket({paymentstatus:status,fees:'No'}),'Paid');
  for(const status of ['Partially Paid','Unpaid','Unlinked','',null])assert.equal(bucket({paymentstatus:status,fees:'Yes'}),'Unpaid');
});
test('course groups retain repeated rows and separate examination, program and paper types',()=>{
  const base={academicyear:'2026',examcode:'E1',programcode:'BP',semester:'1',coursecode:'C1',course:'Course',regno:'S1',papertype:'Theory'};
  const result=summarize([{...base,paymentstatus:'Paid'},{...base,paymentstatus:'Unpaid'},{...base,papertype:'Practical',paymentstatus:'Waived'},{...base,examcode:'E2',paymentstatus:'Unlinked'}]);
  assert.equal(result.length,3);assert.deepEqual([result[0].total,result[0].Paid,result[0].Unpaid],[2,1,1]);
});

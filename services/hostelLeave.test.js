const test=require('node:test'),assert=require('node:assert/strict'),logic=require('./hostelLeave');
test('drafts may be incomplete; submission validates calendar dates, duration, reason and details',()=>{
  assert.equal(logic.form({}).days,0);
  const row=logic.form({from:'2026-12-20',to:'2026-12-22',reason:'Home visit',details:'Family visit',submit:true});assert.equal(row.days,3);
  assert.throws(()=>logic.form({submit:true}));
  assert.throws(()=>logic.form({from:'2026-02-30'}));
  assert.throws(()=>logic.form({from:'2026-12-22',to:'2026-12-20'}));
  assert.throws(()=>logic.form({from:'2026-01-01',to:'2027-01-02'}));
  assert.throws(()=>logic.form({reason:'Forged reason'}));
});
test('filters whitelist fields and operations; calendar range uses IST and leave overlap is inclusive',()=>{
  assert.throws(()=>logic.filters({filters:[{field:'colid',operator:'in',values:['999']}]}));
  assert.throws(()=>logic.filters({filters:[{field:'__proto__',operator:'in',values:['x']}]}));
  assert.throws(()=>logic.filters({filters:[{field:'student',operator:'$where',values:['x']}]}));
  const applied=logic.filters({from:'2026-12-20',to:'2026-12-20',dateMode:'applied'});assert.equal(applied.$and[0].createdAt.$gte.toISOString(),'2026-12-19T18:30:00.000Z');assert.equal(applied.$and[0].createdAt.$lte.toISOString(),'2026-12-20T18:29:59.999Z');
  assert.deepEqual(logic.filters({from:'2026-12-20',to:'2026-12-22',dateMode:'leave'}),{$and:[{to:{$gte:'2026-12-20'}},{from:{$lte:'2026-12-22'}}]});
  assert.equal(logic.filters({filters:[{field:'student',operator:'contains',values:['a.*']}]}).$and[0].student.$regex,'a\\.\\*');
});
test('approval requires the assigned level, preserves sequencing and refuses repeated or self approval',()=>{
  const row={status:'Pending approval',step:0,studentid:'S',levels:[{userid:'A',email:'a@test'},{userid:'B',email:'b@test'}]};
  assert.throws(()=>logic.approval(row,'B','Approved'));
  const next=logic.approval(row,'A','Approved');assert.equal(next.status,'Pending approval');assert.equal(next.currentreviewerid,'B');
  assert.equal(logic.approval({...row,...next},'B','Approved').status,'Approved');
  assert.equal(logic.approval(row,'A','Rejected').status,'Rejected');
  assert.throws(()=>logic.approval({...row,status:'Approved'},'A','Approved'));
  assert.throws(()=>logic.approval({...row,studentid:'A'},'A','Approved'));
});
test('report summaries count every request and include blank hostel assignments',()=>{
  const result=logic.summary([{status:'Approved',days:2,programcode:'BP',reason:'Home visit',buildingname:'A'},{status:'Rejected',days:1,programcode:'BP',reason:'Personal'},{status:'Draft',days:0,programcode:'BT'}]);
  assert.equal(result.total,3);assert.equal(result.days,3);assert.deepEqual(result.programs[0],{name:'BP',value:2});assert.equal(result.buildings.find(r=>r.name==='(Blank)').value,2);
});

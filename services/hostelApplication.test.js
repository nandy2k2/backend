const test = require('node:test'), assert = require('node:assert/strict');
const logic = require('./hostelApplication');
test('availability counts real bed numbers and respects active allocations and legacy reservations', () => {
  const room = { _id: 'R', noofbeds: 4 };
  assert.deepEqual(logic.beds(room, [{roomid:'R',bedno:1},{roomid:'Other',bedno:2},{roomid:'R',bedno:1}], [{roomid:'R',bedno:3}]), [2,4]);
  assert.deepEqual(logic.beds({...room,noofbeds:0}), []);
  assert.deepEqual(logic.beds({...room,noofbeds:1.5}), []);
});
test('only assigned approval level can advance; all levels must approve before final allocation', () => {
  const row = { status:'Pending',studentid:'S',step:0,levels:[{userid:'A',email:'a@test'},{userid:'B',email:'b@test'}] };
  assert.throws(() => logic.decision(row,'B','Approved'));
  const next = logic.decision(row,'A','Approved'); assert.equal(next.status,'Pending'); assert.equal(next.currentreviewerid,'B');
  assert.equal(logic.decision({...row,...next},'B','Approved').status,'Approved');
  assert.equal(logic.decision(row,'A','Rejected').status,'Rejected');
  assert.throws(() => logic.decision({...row,status:'Approved'},'A','Approved'));
  assert.throws(() => logic.decision({...row,studentid:'A'},'A','Approved'));
});
test('workflows validate distinct enabled approvers and assignment indexes guard both bed and student', () => {
  const people = [{_id:'A',role:'Faculty',name:'A',email:'a@test',status:1},{_id:'B',role:'Faculty',name:'B',email:'b@test',status:1}];
  const flow = { levels:[{userid:'A',title:'Warden'},{userid:'B',title:'Final'}] };
  assert.equal(logic.route(flow,people,'S').length,2);
  assert.throws(() => logic.route({levels:[flow.levels[0],flow.levels[0]]},people,'S'));
  assert.throws(() => logic.route(flow,[people[0],{...people[1],isdisabled:'Yes'}],'S'));
  const indexes = require('../Models/hostelbedassignmentmapds').schema.indexes();
  for (const name of ['hostel_one_active_bed','hostel_one_active_student']) assert.ok(indexes.some(([,options]) => options.name === name && options.unique && options.partialFilterExpression.status === 'Active'));
});

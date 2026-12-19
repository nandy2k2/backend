const test=require('node:test'),assert=require('node:assert/strict'),entry=require('./examCoordinatorEntry');
test('entry values whitelist mutable fields and validate amounts, dates and maxima',()=>{
 assert.deepEqual(entry.values('fees',{regularfee:'123',colid:999,examcode:'OTHER',paymentstatus:'Paid'}),{regularfee:123});
 assert.throws(()=>entry.values('fees',{regularfee:-1}),/non-negative/);
 assert.throws(()=>entry.values('marks',{theorymarks:20,theoryobtained:21}),/maximum/);
 assert.throws(()=>entry.values('components',{maxmarks:10,marksobtained:11}),/maximum/);
 assert.throws(()=>entry.values('fines',{startdate:'2026-02-01',enddate:'2026-01-01',amount:1}),/date range/);
 assert.throws(()=>entry.get('__proto__'),/Invalid/);
 assert.throws(()=>entry.values('marks',{attempt:1.5}),/positive integer/);
});

const test=require('node:test'),assert=require('node:assert/strict');
const {cancelledStudentsReport,filterCancelledStudents,reportOptions}=require('../utils/cancelledStudentsReport');
const refunds=[{colid:42,regno:'R1',student:'One',program:'BCA',programcode:'P1',academicyear:'2026-27',feeitem:'Tuition',paid:1000,grossrefund:1000,administrativecharges:200,netrefund:800,refunddate:'2026-12-01',createdAt:'2026-12-02T05:00:00Z'},{colid:42,regno:'R1',student:'One',program:'BCA',programcode:'P1',feeitem:'Library',paid:500,grossrefund:0,refunded:0,administrativecharges:500,netrefund:0,createdAt:'2026-12-02T05:00:00Z'},{colid:43,regno:'R1',paid:99999},{colid:42,regno:'',paid:100}];
const users=[{colid:42,regno:'R1',name:'One',status1:'Admission Cancelled',institution:'College'},{colid:42,regno:'R1',name:'Duplicate user',status1:'Admission Cancelled'},{colid:42,regno:'R2',name:'Two',status1:'Admission Cancelled'},{colid:42,regno:'R3',name:'Inactive only',status:0},{colid:43,regno:'R2',status1:'Admission Cancelled'}];
test('one row per colid/regno, correct item sums and no cross-institution records',()=>{
 const rows=cancelledStudentsReport(refunds,users,42);assert.equal(rows.length,2);
 const row=rows.find(row=>row.regno==='R1');assert.equal(row.paid,1500);assert.equal(row.grossrefund,1000);assert.equal(row.administrativecharges,700);assert.equal(row.netrefund,800);assert.equal(row.items.length,2);assert.equal(row.institution,'College');
 assert.equal(rows.find(row=>row.regno==='R2').netrefund,0);assert.equal(rows.some(row=>row.regno==='R3'),false);
});
test('zero net refund is preserved; missing legacy net is derived without going negative',()=>{
 const rows=cancelledStudentsReport([{colid:42,regno:'R1',refunded:100,administrativecharges:100,netrefund:0},{colid:42,regno:'R2',refunded:100,administrativecharges:20}],[],42);
 assert.equal(rows.find(row=>row.regno==='R1').netrefund,0);assert.equal(rows.find(row=>row.regno==='R2').netrefund,80);
});
test('dynamic filters apply to grouped students without reducing financial totals',()=>{
 const rows=cancelledStudentsReport(refunds,users,42),filtered=filterCancelledStudents(rows,{filters:[{field:'feeitem',values:['Library']},{field:'netrefund',operator:'gte',values:['800']}]});
 assert.equal(filtered.length,1);assert.equal(filtered[0].paid,1500);assert.equal(filtered[0].netrefund,800);assert.ok(reportOptions(rows).feeitem.includes('Library'));
});
test('date range is inclusive in India and excludes unknown cancellation dates',()=>{
 const rows=cancelledStudentsReport(refunds,users,42);assert.equal(filterCancelledStudents(rows,{from:'2026-12-02',to:'2026-12-02'}).length,1);
 assert.equal(filterCancelledStudents(rows,{from:'2026-12-03'}).length,0);assert.throws(()=>filterCancelledStudents(rows,{from:'2026-12-04',to:'2026-12-01'}));assert.throws(()=>filterCancelledStudents(rows,{filters:[{field:'password',values:['secret']}]}));
});

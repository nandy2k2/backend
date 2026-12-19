const test=require('node:test'),assert=require('node:assert/strict');
const logic=require('./examCoordinatorDashboard');
test('programs groups assignments by program and counts exams by type per academic year',()=>{
  const years=[
    {a:{_id:'A1',programcode:'BP',program:'B Pharm',academicyear:'2026-27',regulation:'R1'},exams:[{examcode:'E1',type:'Regular'},{examcode:'E2',type:'Supplementary'},{examcode:'E3'}]},
    {a:{_id:'A2',programcode:'BP',program:'B Pharm',academicyear:'2025-26',regulation:'R1'},exams:[{examcode:'E4',type:'Regular'}]},
    {a:{_id:'A3',programcode:'BA',program:'B Arch',academicyear:'2026-27',regulation:'R2'},exams:[]}
  ];
  const result=logic.programs(years);
  assert.deepEqual(result.map(p=>p.programcode),['BA','BP']);
  const bp=result[1];
  assert.equal(bp.exams,4);assert.deepEqual(bp.bytype,{Regular:3,Supplementary:1});assert.deepEqual(bp.regulations,['R1']);
  assert.deepEqual(bp.years[0],{assignmentid:'A1',academicyear:'2026-27',regulation:'R1',exams:3,bytype:{Regular:2,Supplementary:1}});
  assert.equal(result[0].exams,0);
});
test('students rolls examroll rows up to one row per student',()=>{
  const rows=[{regno:'S1',student:'Asha',coursecode:'C1',paymentstatus:'Paid',shortbarcode:'X1'},{regno:'S1',student:'Asha',coursecode:'C2',paymentstatus:'Unpaid'},{regno:'S2',student:'Ravi',coursecode:'C1',paymentstatus:'Waived'},{regno:'',student:'No regno'}];
  const result=logic.students(rows);
  assert.equal(result.length,2);
  assert.deepEqual({courses:result[0].courses,paid:result[0].paid,unpaid:result[0].unpaid,barcodes:result[0].barcodes},{courses:2,paid:1,unpaid:1,barcodes:1});
});
test('overview counts barcodes',()=>{
  const s=logic.overview({roll:[{regno:'S1',shortbarcode:'A'},{regno:'S1'},{regno:'S2',shortbarcode:'B'}]});
  assert.equal(s.barcodes,2);assert.equal(s.students,2);assert.equal(s.atkt,undefined);
});

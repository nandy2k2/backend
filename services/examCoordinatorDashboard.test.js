const test=require('node:test'),assert=require('node:assert/strict'),logic=require('./examCoordinatorDashboard');
test('exam discovery uses populated program records or an explicit master program mapping',()=>{
 const a={programcode:'BP',regulation:'R'};const source={courses:[{examcode:'E',exam:'Old exam name'}],exams:[{examcode:'E',examname:'Renamed exam'},{examcode:'OTHER',examname:'Other',programcode:'BT'},{examcode:'OWN',examname:'Own',programcode:'BP',regulation:'R'}]};
 assert.deepEqual(logic.exams(a,source).map(r=>r.examcode).sort(),['E','OWN']);assert.equal(logic.exams(a,source).find(r=>r.examcode==='E').exam,'Renamed exam');
});
test('overview counts students separately from entries and does not merge course types or infer payment from fees eligibility',()=>{
 const source={roll:[{regno:'S1',paymentstatus:'Paid',fees:'No'},{regno:'S1',paymentstatus:'Unpaid',fees:'Yes'},{regno:'S2',paymentstatus:'Partially Paid'},{regno:'',fees:'Yes'}],courses:[{semester:'1',coursecode:'C',coursetype:'Theory',examdate:'2026-12-20',examslot:'AM'},{semester:'1',coursecode:'C',coursetype:'Practical',examdate:'2026-12-21',examslot:''}],marks:[{regno:'S1',semester:'1',coursecode:'C',status:'Pass'},{regno:'S2',semester:'1',coursecode:'C',status:'Fail'}],fees:[{semester:'1',coursecode:'C',status:'Active'}],forms:[{status:'Submitted'},{status:'Draft'}]};
 const result=logic.overview(source);assert.equal(result.students,2);assert.equal(result.rollentries,4);assert.equal(result.distinctcourses,2);assert.equal(result.timetable,1);assert.equal(result.unscheduled,1);assert.equal(result.payments.Unlinked,1);assert.equal(result.forms,2);assert.equal(result.markstudents,2);assert.equal(result.markcourses,1);assert.equal(result.missingfees,0);
});
const base={colid:30,academicyear:'2026',regulation:'R',examcode:'E',programcode:'BP',semester:'1',coursecode:'C',regno:'S1',student:'Alice',approvalstatus:'Approved',attendance:'Present',credits:4,updatedAt:'2026-01-01'};
test('interim sums already weighted approved totals once and keeps student/semester/course identities',()=>{
 const rows=[{...base,_id:'A',componenttype:'Theory',assessmentcomponent:'Mid',maxmarks:60,marksobtained:45},{...base,_id:'B',componenttype:'Practical',assessmentcomponent:'Lab',maxmarks:40,marksobtained:30},{...base,_id:'C',semester:'2',componenttype:'Theory',assessmentcomponent:'Mid',maxmarks:100,marksobtained:50}];
 const result=logic.interim(rows);assert.equal(result.length,2);assert.equal(result[0].total,100);assert.equal(result[0].obtained,75);assert.equal(result[0].credit,4);assert.equal(result[0].ready,true);
 assert.notEqual(result[0].fingerprint,logic.interim([{...rows[0],marksobtained:46},rows[1]])[0].fingerprint);
});
test('unapproved, missing allocated components, invalid marks and Viva never silently transfer',()=>{
 const row={...base,_id:'A',componenttype:'Theory',assessmentcomponent:'Mid',maxmarks:20,marksobtained:10};
 assert.equal(logic.interim([{...row,approvalstatus:'Draft'}])[0].ready,false);
 assert.equal(logic.interim([row],[{...base,componenttype:'Theory',assessmentcomponent:'External'}])[0].ready,false);
 assert.equal(logic.interim([{...row,marksobtained:21}])[0].ready,false);
 assert.equal(logic.interim([{...row,componenttype:'Viva'}])[0].ready,false);
 assert.equal(logic.interim([{...row,attendance:'Absent'}])[0].obtained,0);
});

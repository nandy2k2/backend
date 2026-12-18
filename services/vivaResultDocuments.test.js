const {test}=require('node:test'),assert=require('node:assert/strict'),logic=require('./vivaResultDocuments');
test('latest attempts are selected and credits weight grade points, not saved gpa twice',()=>{
 const rows=[{_id:'1',semester:'1',coursecode:'A',attempt:1,credit:4,overallgrade:'B',overallgradepoint:6,status:'Pass'},{_id:'2',semester:'1',coursecode:'A',attempt:2,credit:4,overallgrade:'A',overallgradepoint:8,status:'Pass'},{_id:'3',semester:'2',coursecode:'B',credit:2,overallgrade:'A+',overallgradepoint:9,status:'Pass'}];
 const result=logic.build([rows[2]],rows);assert.equal(result.cumulative.credits,6);assert.equal(result.cumulative.average,8.33);assert.equal(result.summary.average,9);
});
test('selected rule grades raw total obtained without mutating marks; failures force zero',()=>{
 const rows=[{semester:'1',coursecode:'A',credit:4,theoryobtained:40,practicalmarks:20,vivaobtained:10,status:'Pass'}],rule=[{frommarks:60,tomarks:80,grade:'A',gradepoint:8}];
 const result=logic.grade(rows,rule);assert.equal(result[0].grade,'A');assert.equal(rows[0].grade,undefined);assert.equal(logic.grade([{...rows[0],status:'Fail'}],rule)[0].gradepoint,0);assert.throws(()=>logic.grade(rows,[]));assert.throws(()=>logic.grade(rows,[...rule,...rule]));
});

const test = require('node:test'), assert = require('node:assert/strict'), L = require('../services/feeRefundAttendance');
test('summary keeps courses, academic years, semesters and sources separate', () => {
 const rows = [L.normalize({_id:'a',coursecode:'PHY',course:'Physics',year:'2026-27',semester:'1',status:1},'Integrated LMS','status'),L.normalize({_id:'b',coursecode:'PHY',year:'2026-27',semester:'1',status:0},'Integrated LMS','status'),L.normalize({_id:'c',coursecode:'PHY',year:'2026-27',semester:'1',status:9},'Integrated LMS','status'),L.normalize({_id:'d',coursecode:'PHY',academicyear:'2026-27',semester:'1',attendance:1},'NEP LMS','attendance')];
 const groups=L.summarize(rows); assert.equal(groups.length,2); const legacy=groups.find(g=>g.source==='Integrated LMS'); assert.equal(legacy.present,1); assert.equal(legacy.absent,1); assert.equal(legacy.unmarked,1); assert.equal(legacy.total,3); assert.equal(legacy.percentage,50);
 assert.equal(L.summarize([L.normalize({_id:'x',att:null},'Attendance New','att')])[0].percentage,null);
});
test('all attendance reads use verified institution and unique regno identity; no mutations',async()=>{
 const queries=[]; const User={countDocuments:async q=>{assert.equal(q.colid,30);return 1;}};
 const model=name=>({find:q=>{queries.push({name,q});return{select(){return this;},lean:async()=>[{_id:name,course:'Physics',coursecode:'PHY',status:1,att:0,attendance:1}]};}});
 const result=await L.load(30,{_id:'student',name:'Test',regno:'R1',email:'test@example.com'},{User,model}); assert.equal(result.records.length,3); assert.equal(result.courses.length,3); assert(queries.every(c=>c.q.colid===30)); assert.equal(queries.find(c=>c.name==='attendance').q.regno,'R1'); const nep=queries.find(c=>c.name==='neplmsattendanceds').q; assert.deepEqual(nep.$or[0],{studentid:'student'}); assert(nep.$or.some(c=>c.studentid===null&&c.regno==='R1'));
});
test('ambiguous enrollment numbers exclude regno-only legacy data but retain student-ID NEP records',async()=>{
 const queried=[]; const result=await L.load(30,{_id:'student',regno:'DUP',email:'unique@example.com'},{User:{countDocuments:async q=>q.regno?2:1},model:name=>({find:q=>{queried.push({name,q});return{select(){return this;},lean:async()=>[]};}})});
 assert.equal(queried.length,1); assert.equal(queried[0].name,'neplmsattendanceds'); assert(!queried[0].q.$or.some(c=>c.regno)); assert.equal(result.warnings.length,1);
});
test('partial source failure is visible; all-source failure is not misreported as zero attendance',async()=>{
 const deps={User:{countDocuments:async()=>1},model:name=>({find:()=>({select(){return this;},lean:async()=>{if(name!=='neplmsattendanceds')throw Error('offline');return[];}})})};
 const result=await L.load(30,{_id:'s',regno:'R'},deps); assert.equal(result.warnings.length,2);
 await assert.rejects(L.load(30,{_id:'s',regno:'R'},{...deps,model:()=>({find:()=>{throw Error('offline');}})}),/Unable to load/);
});

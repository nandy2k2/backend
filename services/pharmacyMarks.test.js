const test=require('node:test'),assert=require('node:assert/strict'),pm=require('./pharmacyMarks');
const id=n=>String(n).padStart(24,'a');
const structure={name:'B Pharm theory',fullmarks:100,scaledfullmarks:50,roundoff:true,components:[
  {code:'E',name:'External',fullmarks:60,subcomponents:[{_id:id(1),name:'Paper',fullmarks:80,scaledmarks:60,questions:4}]},
  {code:'M',name:'Mid',fullmarks:20,subcomponents:[{_id:id(2),name:'Test 1',fullmarks:20,scaledmarks:10,questions:2},{_id:id(3),name:'Test 2',fullmarks:20,scaledmarks:10,questions:2}]},
  {code:'I',name:'Internal',fullmarks:10,subcomponents:[{_id:id(4),name:'Assignment',fullmarks:10,scaledmarks:10,questions:1}]},
  {code:'V',name:'Viva',fullmarks:10,subcomponents:[{_id:id(5),name:'Viva',fullmarks:25,scaledmarks:10,questions:1}]}]};
test('normaliseStructure cleans input, keeps E M I V order and validates numbers',()=>{
  const s=pm.normaliseStructure({name:' Theory ',fullmarks:'100',scaledfullmarks:50,roundoff:true,components:[{code:'V',fullmarks:10,subcomponents:[{name:'Viva',fullmarks:25,scaledmarks:10,questions:1}]},{code:'E',name:'External',fullmarks:90,subcomponents:[{name:'Paper',fullmarks:80,scaledmarks:90,questions:5}]}]});
  assert.equal(s.name,'Theory');assert.equal(s.fullmarks,100);assert.deepEqual(s.components.map(c=>c.code),['E','M','I','V']);assert.equal(s.components[1].name,'M');assert.equal(s.roundoff,true);
  assert.deepEqual(pm.structureIssues(s),[]);
  assert.throws(()=>pm.normaliseStructure({name:'x',fullmarks:0,scaledfullmarks:1}),/Full marks/);
  assert.throws(()=>pm.normaliseStructure({name:'x',fullmarks:10,scaledfullmarks:1,components:[{code:'E',fullmarks:10,subcomponents:[{name:'a',fullmarks:5,scaledmarks:10,questions:1.5}]}]}),/whole number/);
  assert.throws(()=>pm.normaliseStructure({name:'x',fullmarks:10,scaledfullmarks:1,components:[{code:'E',fullmarks:10,subcomponents:[{name:'a',fullmarks:5,scaledmarks:5,questions:1},{name:'A',fullmarks:5,scaledmarks:5,questions:1}]}]}),/unique/);
  assert.throws(()=>pm.normaliseStructure({name:'x',fullmarks:10,scaledfullmarks:1,components:[{code:'X'},{code:'E'},{code:'M'},{code:'I'},{code:'V'}]}),/Only components/);
});
test('structureIssues reports allocation and scaling gaps',()=>{
  assert.deepEqual(pm.structureIssues(structure),[]);
  const bad={...structure,components:[{code:'E',fullmarks:50,subcomponents:[{_id:id(1),name:'P',fullmarks:80,scaledmarks:40,questions:1}]},{code:'M',fullmarks:10,subcomponents:[]},{code:'I',fullmarks:0,subcomponents:[{name:'x',fullmarks:1,scaledmarks:1,questions:1}]},{code:'V',fullmarks:0,subcomponents:[]}]};
  assert.deepEqual(pm.structureIssues(bad),['Components allocate 60 of 100 full marks','E sub-components scale to 40 of 50','M has no sub-components','I has sub-components but no full marks']);
});
test('processStudent scales sub-components, sums components and rounds the final when switched on',()=>{
  const r=pm.processStudent(structure,{[id(1)]:{total:70},[id(2)]:{total:15},[id(3)]:{total:17},[id(4)]:{total:9},[id(5)]:{total:20}});
  assert.deepEqual(r.components.map(c=>[c.code,c.obtained]),[['E',52.5],['M',16],['I',9],['V',8]]);
  assert.equal(r.obtained,85.5);assert.equal(r.scaled,42.75);assert.equal(r.final,43);assert.equal(r.status,'Complete');
  const raw=pm.processStudent({...structure,roundoff:false},{[id(1)]:{total:70}});
  assert.equal(raw.final,raw.scaled);assert.equal(raw.status,'Incomplete');assert.deepEqual(raw.missing,['M · Test 1','M · Test 2','I · Assignment','V · Viva']);
});
test('entryValues checks question count, per-question and total limits; all blank means no entry',()=>{
  const sub=structure.components[0].subcomponents[0];
  assert.deepEqual(pm.entryValues(sub,[10,'',5.5,null],'S1'),{questions:[10,null,5.5,null],total:15.5});
  assert.equal(pm.entryValues(sub,['','','',''],'S1'),null);
  assert.throws(()=>pm.entryValues(sub,[1,2,3],'S1'),/expected 4/);
  assert.throws(()=>pm.entryValues(sub,[30,30,30,0],'S1'),/more than its full marks/);
  assert.throws(()=>pm.entryValues(sub,[-1,0,0,0],'S1'),/at least 0/);
  assert.throws(()=>pm.entryValues(sub,['abc',0,0,0],'S1'),/Enter/);
});
test('breakingEdits protects sub-components that already have marks',()=>{
  const after=JSON.parse(JSON.stringify(structure));after.components[1].subcomponents.pop();after.components[0].subcomponents[0].questions=3;
  assert.deepEqual(pm.breakingEdits(structure,after,new Set([id(1),id(3)])),['E · Paper already has marks for 4 questions','M · Test 2 already has marks and cannot be removed']);
  assert.deepEqual(pm.breakingEdits(structure,after,new Set([id(4)])),[]);
});
test('progress counts only roll students and assigned sub-components; window uses IST dates',()=>{
  const p=pm.progress({subcomponentids:[id(2),id(3)]},[{regno:'1'},{regno:'2'}],[{regno:'1',subcomponentid:id(2)},{regno:'1',subcomponentid:id(3)},{regno:'2',subcomponentid:id(2)},{regno:'9',subcomponentid:id(2)},{regno:'2',subcomponentid:id(4)}]);
  assert.deepEqual(p,{students:2,expected:4,entered:3,studentsdone:1,percent:75});
  assert.equal(pm.todayIST(Date.parse('2026-03-01T19:00:00Z')),'2026-03-02');
  const a={startdate:'2026-03-02',enddate:'2026-03-05'};
  assert.equal(pm.windowState(a,'2026-03-01'),'Upcoming');assert.equal(pm.windowState(a,'2026-03-05'),'Open');assert.equal(pm.windowState(a,'2026-03-06'),'Closed');
  assert.equal(pm.isDate('2026-02-30'),false);assert.equal(pm.isDate('2026-02-28'),true);
});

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

const sub=(n,name,full,scaled,q=1)=>({_id:id(n),name,fullmarks:full,scaledmarks:scaled,questions:q});
test('remedial set: validated like regular, max marks optional and not above the component full marks',()=>{
  const s=pm.normaliseStructure({name:'T',fullmarks:100,scaledfullmarks:100,components:[{code:'E',fullmarks:100,subcomponents:[{name:'Paper',fullmarks:100,scaledmarks:100,questions:5}],remedial:{maxmarks:'',copied:true,subcomponents:[{name:'Paper',fullmarks:100,scaledmarks:100,questions:5}]}},{code:'M',fullmarks:0}]});
  assert.equal(s.components[0].remedial.maxmarks,null);assert.equal(s.components[0].remedial.copied,true);assert.equal(s.components[0].remedial.subcomponents.length,1);
  assert.deepEqual(s.components[1].remedial,{maxmarks:null,copied:false,subcomponents:[]});
  assert.throws(()=>pm.normaliseStructure({name:'T',fullmarks:100,scaledfullmarks:100,components:[{code:'E',fullmarks:40,remedial:{maxmarks:50}}]}),/cannot be more than its full marks 40/);
  assert.throws(()=>pm.normaliseStructure({name:'T',fullmarks:100,scaledfullmarks:100,components:[{code:'E',fullmarks:40,remedial:{subcomponents:[{name:'a',fullmarks:5,scaledmarks:5,questions:1},{name:'A',fullmarks:5,scaledmarks:5,questions:1}]}}]}),/E \(Remedial\) must be unique/);
  const bad={...s,components:s.components.map((c,i)=>i?c:{...c,remedial:{...c.remedial,subcomponents:[{name:'Paper',fullmarks:100,scaledmarks:80,questions:5}]}})};
  assert.deepEqual(pm.structureIssues(bad),['E remedial sub-components scale to 80 of 100']);
});
test('general structure: free component names, stable C codes, unique names, 1-20 components',()=>{
  const g=pm.normaliseStructure({name:'Lab',fullmarks:50,scaledfullmarks:50,components:[{code:'C2',name:'Practical',fullmarks:30,subcomponents:[{name:'Exp',fullmarks:30,scaledmarks:30,questions:3}]},{name:'Record',fullmarks:20,subcomponents:[{name:'Book',fullmarks:10,scaledmarks:20,questions:1}]}]},'general');
  assert.equal(g.kind,'general');assert.deepEqual(g.components.map(c=>[c.code,c.name]),[['C2','Practical'],['C1','Record']]);assert.deepEqual(pm.structureIssues(g),[]);
  g.components[1].fullmarks=10;assert.deepEqual(pm.structureIssues(g),['Components allocate 40 of 50 full marks','Record sub-components scale to 20 of 10']);
  assert.throws(()=>pm.normaliseStructure({name:'x',fullmarks:10,scaledfullmarks:10,components:[]},'general'),/at least one component/);
  assert.throws(()=>pm.normaliseStructure({name:'x',fullmarks:10,scaledfullmarks:10,components:[{name:'A'},{name:'a'}]},'general'),/Component names must be unique/);
  assert.throws(()=>pm.normaliseStructure({name:'x',fullmarks:10,scaledfullmarks:10,components:[{name:''}]},'general'),/name for component 1/);
});
test('remedial processing: remedial component replaces regular, capped at max marks; blank max = actual marks; others stay regular',()=>{
  const s={name:'T',fullmarks:100,scaledfullmarks:50,roundoff:false,components:[
    {code:'E',name:'External',fullmarks:60,subcomponents:[sub(1,'Paper',60,60)],remedial:{maxmarks:30,subcomponents:[sub(11,'Paper',60,60)]}},
    {code:'M',name:'Mid',fullmarks:40,subcomponents:[sub(2,'Test',40,40)],remedial:{maxmarks:null,subcomponents:[sub(12,'Retest',20,40)]}},
    {code:'I',fullmarks:0,subcomponents:[]},{code:'V',fullmarks:0,subcomponents:[]}]};
  const reg=pm.processStudent(s,{[id(1)]:{total:20},[id(2)]:{total:10}});
  assert.equal(reg.mode,'Regular');assert.equal(reg.obtained,30);
  const r=pm.processStudent(s,{[id(1)]:{total:20},[id(2)]:{total:10},[id(11)]:{total:50},[id(12)]:{total:15}},'Remedial');
  assert.deepEqual(r.components.map(c=>[c.code,c.obtained,c.remedial,c.actual]),[['E',30,true,50],['M',30,true,30]]);
  assert.equal(r.obtained,60);assert.equal(r.scaled,30);assert.equal(r.status,'Complete');
  assert.deepEqual(r.subcomponents.map(x=>[x.componentcode,x.set,x.name]),[['E','Remedial','Paper'],['M','Remedial','Retest']]);
  const onlyE=pm.processStudent(s,{[id(2)]:{total:25},[id(11)]:{total:10}},'Remedial');
  assert.deepEqual(onlyE.components.map(c=>[c.code,c.obtained,c.remedial]),[['E',10,true],['M',25,false]],'a component without remedial marks keeps its regular marks');
});
test('marks entered in a remedial sub-component cannot be removed or moved to regular; findSub reports the set',()=>{
  const before={components:[{code:'E',subcomponents:[sub(1,'Paper',60,60)],remedial:{subcomponents:[sub(11,'Paper',60,60,2)]}}]};
  assert.equal(pm.findSub(before,id(11)).mode,'Remedial');assert.equal(pm.findSub(before,id(1)).mode,'Regular');
  assert.deepEqual(pm.breakingEdits(before,{components:[{code:'E',subcomponents:[sub(1,'Paper',60,60)],remedial:{subcomponents:[]}}]},new Set([id(11)])),['E · Paper (Remedial) already has marks and cannot be removed']);
  assert.deepEqual(pm.breakingEdits(before,{components:[{code:'E',subcomponents:[sub(11,'Paper',60,60,2)],remedial:{subcomponents:[]}}]},new Set([id(11)])),['E · Paper (Remedial) already has marks and cannot move']);
});

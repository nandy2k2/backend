const test=require('node:test'),assert=require('node:assert/strict');
const router=require('./pharmacyMarks');
const Structure=require('../Models/pharmamarkstructureds'),CourseMap=require('../Models/pharmamarkcoursemapds'),Assign=require('../Models/pharmamarkassignds'),Entry=require('../Models/pharmamarkentryds');
const Roll=require('../Models/conductexamrollds'),User=require('../Models/user'),Exams=require('../Models/conductexamds'),Menu=require('../Models/menuaccessds'),Exclusion=require('../Models/userPageExclusion'),extra=require('../services/additionalAccess');
const q=v=>({select(){return this;},sort(){return this;},limit(){return this;},lean:async()=>v,then(r,j){return Promise.resolve(v).then(r,j);}});
const handle=(method,path)=>router.stack.find(l=>l.route?.path===path&&l.route.methods[method]).route.stack[0].handle;
const res=()=>({code:200,status(c){this.code=c;return this;},sendStatus(c){this.code=c;return this;},json(d){this.data=d;return this;}});
const admin={_id:'u0',colid:30,email:'admin@test',role:'All'},faculty={_id:'u1',colid:30,email:'teacher@test',role:'Faculty'};
const id=n=>String(n).padStart(24,'a');
const structure={_id:id(9),colid:30,name:'Theory',fullmarks:100,scaledfullmarks:50,components:[{code:'E',fullmarks:100,subcomponents:[{_id:id(1),name:'Paper',fullmarks:80,scaledmarks:100,questions:2}]},{code:'M',fullmarks:0,subcomponents:[]},{code:'I',fullmarks:0,subcomponents:[]},{code:'V',fullmarks:0,subcomponents:[]}]};
function stub(pairs){const saved=pairs.map(([o,k])=>[o,k,o[k]]);return {set(o,k,v){o[k]=v;},restore(){for(const [o,k,v] of saved)o[k]=v;}};}
Exclusion.exists=async()=>false;
const iso=d=>new Date(Date.now()+330*60000+d*86400000).toISOString().slice(0,10);

test('pages are enforced: a role without the page is refused',async()=>{
  const s=stub([[Exclusion,'exists'],[Menu,'exists'],[extra,'hasPage']]);
  s.set(Exclusion,'exists',async()=>false);s.set(Menu,'exists',async()=>false);s.set(extra,'hasPage',async()=>false);
  try{const r=res();await handle('get','/structures')({actor:{...faculty,role:'Clerk'},query:{},params:{}},r);assert.equal(r.code,403);}finally{s.restore();}
});
test('creating a structure stores the actor colid and drops client ids',async()=>{
  const s=stub([[Structure,'create']]);let saved;s.set(Structure,'create',async d=>{saved=d;return {toObject:()=>d};});
  try{const r=res();await handle('post','/structures')({actor:admin,body:{name:'T',fullmarks:100,scaledfullmarks:50,colid:1,components:[{code:'E',fullmarks:100,subcomponents:[{_id:id(5),name:'P',fullmarks:100,scaledmarks:100,questions:5}]}]}},r);
    assert.equal(r.code,200);assert.equal(saved.colid,30);assert.equal(saved.user,'admin@test');assert.equal(saved.components[0].subcomponents[0]._id,undefined);
  }finally{s.restore();}
});
test('assignment requires mapped courses sharing one structure, a colid user and an exam of the program',async()=>{
  const s=stub([[CourseMap,'find'],[Structure,'findOne'],[User,'findOne'],[Exams,'findOne'],[Assign,'findOne'],[Assign,'insertMany']]);let inserted,userFilter;
  const body={academicyear:'2026-27',regulation:'R1',programcode:'BP',semester:'1',coursecodes:['C1','C2'],componentcode:'E',subcomponentids:[id(1)],useremail:'Teacher@Test',startdate:'2026-01-01',enddate:'2026-01-10',examcode:'EX1'};
  s.set(CourseMap,'find',f=>{assert.equal(f.colid,30);return q([{coursecode:'C1',structureid:id(9),course:'One'}]);});
  try{
    let r=res();await handle('post','/assignments')({actor:admin,body},r);assert.equal(r.code,400);assert.match(r.data.message,/No marks structure is assigned to C2/);
    s.set(CourseMap,'find',()=>q([{coursecode:'C1',structureid:id(9)},{coursecode:'C2',structureid:id(8)}]));
    r=res();await handle('post','/assignments')({actor:admin,body},r);assert.match(r.data.message,/different structures/);
    s.set(CourseMap,'find',()=>q([{coursecode:'C1',structureid:id(9),course:'One',program:'B Pharm'},{coursecode:'C2',structureid:id(9),course:'Two',program:'B Pharm'}]));
    s.set(Structure,'findOne',f=>{assert.equal(f.colid,30);return q(structure);});
    s.set(User,'findOne',f=>{userFilter=f;return q({name:'Teacher',email:'Teacher@Test'});});
    s.set(Exams,'findOne',()=>q({examname:'Final',examcode:'EX1',programcode:'BP'}));s.set(Assign,'findOne',()=>q(null));s.set(Assign,'insertMany',async rows=>{inserted=rows;});
    r=res();await handle('post','/assignments')({actor:admin,body:{...body,subcomponentids:[id(7)]}},r);assert.match(r.data.message,/sub-components of the chosen component/);
    r=res();await handle('post','/assignments')({actor:admin,body},r);
    assert.equal(r.code,200);assert.equal(userFilter.colid,30);assert.equal(inserted.length,2);
    assert.deepEqual(inserted.map(x=>[x.colid,x.coursecode,x.useremail,x.exam,x.componentcode]),[[30,'C1','teacher@test','Final','E'],[30,'C2','teacher@test','Final','E']]);
    s.set(Exams,'findOne',f=>{assert.deepEqual(f,{colid:30,academicyear:'2026-27',examcode:'EX1'});return q({examname:'Common',examcode:'EX1',programcode:''});});
    r=res();await handle('post','/assignments')({actor:admin,body},r);assert.equal(r.code,200);assert.equal(inserted[0].exam,'Common');
  }finally{s.restore();}
});
test('marks entry: only the assigned user, only inside the window, only roll students, question-wise and total saved',async()=>{
  const s=stub([[Exclusion,'exists'],[Menu,'exists'],[Assign,'findOne'],[Structure,'findOne'],[Roll,'find'],[Entry,'bulkWrite']]);let ops,assignFilter;
  s.set(Exclusion,'exists',async()=>false);s.set(Menu,'exists',async f=>f.path==='/pharmacy-marks-entry');
  const a={_id:id(3),colid:30,academicyear:'2026-27',regulation:'R1',programcode:'BP',program:'B Pharm',semester:'1',course:'One',coursecode:'C1',exam:'Final',examcode:'EX1',structureid:id(9),componentcode:'E',subcomponentids:[id(1)],useremail:'teacher@test',startdate:iso(-1),enddate:iso(1)};
  s.set(Assign,'findOne',f=>{assignFilter=f;return q(a);});s.set(Structure,'findOne',()=>q(structure));
  s.set(Roll,'find',f=>{assert.deepEqual(f,{colid:30,academicyear:'2026-27',examcode:'EX1',programcode:'BP',coursecode:'C1'});return q([{regno:'S1',student:'Asha'},{regno:'S1',student:'Asha'},{regno:'S2',student:'Ravi'}]);});
  s.set(Entry,'bulkWrite',async o=>{ops=o;});
  try{
    let r=res();await handle('post','/entry/sheet/:id')({actor:faculty,params:{id:id(3)},body:{rows:[{regno:'S1',marks:{[id(1)]:[30,'12.5']}},{regno:'S2',marks:{[id(1)]:['','']}}]}},r);
    assert.equal(r.code,200);assert.equal(assignFilter.useremail,'teacher@test');assert.equal(assignFilter.colid,30);
    assert.deepEqual(ops[0].updateOne.update.$set.questions,[30,12.5]);assert.equal(ops[0].updateOne.update.$set.total,42.5);assert.equal(ops[0].updateOne.filter.colid,30);assert.equal(ops[0].updateOne.filter.regno,'S1');
    assert.ok(ops[1].deleteOne);
    r=res();await handle('post','/entry/sheet/:id')({actor:faculty,params:{id:id(3)},body:{rows:[{regno:'X9',marks:{[id(1)]:[1,1]}}]}},r);assert.match(r.data.message,/not on the examroll/);
    r=res();await handle('post','/entry/sheet/:id')({actor:faculty,params:{id:id(3)},body:{rows:[{regno:'S1',marks:{[id(2)]:[1,1]}}]}},r);assert.match(r.data.message,/not assigned to you/);
    a.enddate=iso(-1);a.startdate=iso(-3);
    r=res();await handle('post','/entry/sheet/:id')({actor:faculty,params:{id:id(3)},body:{rows:[{regno:'S1',marks:{[id(1)]:[1,1]}}]}},r);assert.equal(r.code,403);assert.match(r.data.message,/closed/);
    s.set(Assign,'findOne',()=>q(null));
    r=res();await handle('get','/entry/sheet/:id')({actor:faculty,params:{id:id(3)}},r);assert.equal(r.code,403);
  }finally{s.restore();}
});
test('exam options come from Create exam for the academic year only, de-duplicated by exam code',async()=>{
  const s=stub([[Exams,'find']]);let filter;
  s.set(Exams,'find',f=>{filter=f;return q([{examname:'End semester',examcode:'ES26',programcode:'BP',type:'Regular'},{examname:'End semester',examcode:'ES26',programcode:'DP'},{examname:'',examcode:'MID'},{examname:'No code'}]);});
  try{const r=res();await handle('get','/options/exams')({actor:admin,query:{academicyear:'2026-27',programcodes:'XX'}},r);
    assert.deepEqual(filter,{colid:30,academicyear:'2026-27'});
    assert.deepEqual(r.data.map(e=>[e.exam,e.examcode]),[['End semester','ES26'],['MID','MID']]);
    r.code=200;const r2=res();await handle('get','/options/exams')({actor:admin,query:{}},r2);assert.equal(r2.code,400);
  }finally{s.restore();}
});

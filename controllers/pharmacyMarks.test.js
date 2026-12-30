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
    let r=res();await handle('post','/assignments')({actor:admin,body},r);assert.equal(r.code,400);assert.match(r.data.message,/Choose a marks structure for C2/);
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
test('a course without a structure gets the chosen one, only when everything is valid and the structures page is allowed',async()=>{
  const Courses=require('../Models/regulationcoursemapds'),s=stub([[CourseMap,'find'],[CourseMap,'insertMany'],[Courses,'find'],[Structure,'findOne'],[User,'findOne'],[Exams,'findOne'],[Assign,'findOne'],[Assign,'insertMany'],[Menu,'exists'],[extra,'hasPage']]);let maps=null,inserted=null,master=[{program:'B Pharm',course:'Two',coursecode:'C2'}];
  const body={academicyear:'2026-27',regulation:'R1',programcode:'BP',semester:'1',coursecodes:['C1','C2'],structureid:id(9),componentcode:'E',subcomponentids:[id(1)],useremail:'t@test',startdate:'2026-01-01',enddate:'2026-01-10',examcode:'EX1'};
  s.set(CourseMap,'find',()=>q([{coursecode:'C1',structureid:id(9),course:'One'}]));s.set(CourseMap,'insertMany',async x=>{maps=x;});s.set(Courses,'find',f=>{assert.equal(f.colid,30);return q(master);});s.set(Structure,'findOne',()=>q(structure));
  s.set(User,'findOne',()=>q({name:'T',email:'t@test'}));s.set(Exams,'findOne',()=>q(null));s.set(Assign,'findOne',()=>q(null));s.set(Assign,'insertMany',async x=>{inserted=x;});s.set(extra,'hasPage',async()=>false);
  const post=async(actor,b)=>{const r=res();await handle('post','/assignments')({actor,body:b},r);return r;};
  try{
    assert.match((await post(admin,body)).data.message,/Select an exam/);assert.equal(maps,null);
    s.set(Exams,'findOne',()=>q({examname:'Final',examcode:'EX1'}));
    assert.match((await post(admin,{...body,structureid:id(8)})).data.message,/different structures/);assert.equal(maps,null);
    s.set(Menu,'exists',async f=>f.path==='/pharmacy-marks-entry-assignment');const no=await post(faculty,body);assert.equal(no.code,403);assert.match(no.data.message,/access to Marks structures/);assert.equal(maps,null);
    assert.equal((await post(admin,body)).code,200);assert.deepEqual(maps.map(m=>[m.colid,m.coursecode,String(m.structureid),m.course]),[[30,'C2',id(9),'Two']]);assert.deepEqual(inserted.map(x=>x.coursecode),['C1','C2']);
    master=[];assert.match((await post(admin,body)).data.message,/not in the course list/);
  }finally{s.restore();}
});
test('marks entry: only the assigned user, only inside the window, only roll students, question-wise and total saved',async()=>{
  const s=stub([[Exclusion,'exists'],[Menu,'exists'],[Assign,'findOne'],[Structure,'findOne'],[Roll,'find'],[Entry,'bulkWrite']]);let ops,assignFilter;
  s.set(Exclusion,'exists',async()=>false);s.set(Menu,'exists',async f=>f.path==='/pharmacy-marks-entry');
  const a={_id:id(3),colid:30,academicyear:'2026-27',regulation:'R1',programcode:'BP',program:'B Pharm',semester:'1',course:'One',coursecode:'C1',exam:'Final',examcode:'EX1',structureid:id(9),componentcode:'E',subcomponentids:[id(1)],useremail:'teacher@test',startdate:iso(-1),enddate:iso(1)};
  s.set(Assign,'findOne',f=>{assignFilter=f;return q(a);});s.set(Structure,'findOne',()=>q(structure));
  s.set(Roll,'find',f=>{assert.deepEqual(f,{colid:30,academicyear:'2026-27',examcode:'EX1',programcode:'BP',coursecode:'C1'});return q([{regno:'S1',student:'Asha',attended:'Yes'},{regno:'S1',student:'Asha',attended:'Yes'},{regno:'S2',student:'Ravi',attended:'Yes'},{regno:'S3',student:'Absent',attended:'No',attendedmark:'Absent'}]);});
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

const RemedialResult=require('../Models/pharmamarkresultremedialds'),Result=require('../Models/pharmamarkresultds');
const remStructure={...structure,components:structure.components.map(c=>c.code==='E'?{...c,remedial:{maxmarks:40,subcomponents:[{_id:id(2),name:'Paper',fullmarks:80,scaledmarks:100,questions:2}]}}:c)};
test('remedial and general assignments: right set, right page, right kind',async()=>{
  const s=stub([[CourseMap,'find'],[Structure,'findOne'],[User,'findOne'],[Exams,'findOne'],[Assign,'findOne'],[Assign,'insertMany'],[Menu,'exists'],[extra,'hasPage']]);let inserted;
  const body={academicyear:'2026-27',regulation:'R1',programcode:'BP',semester:'1',coursecodes:['C1'],componentcode:'E',subcomponentids:[id(1)],useremail:'t@test',startdate:'2026-01-01',enddate:'2026-01-10',examcode:'EX1',mode:'Remedial'};
  s.set(CourseMap,'find',()=>q([{coursecode:'C1',structureid:id(9),course:'One'}]));s.set(Structure,'findOne',()=>q(remStructure));
  s.set(User,'findOne',()=>q({name:'T',email:'t@test'}));s.set(Exams,'findOne',()=>q({examname:'Final',examcode:'EX1'}));s.set(Assign,'findOne',()=>q(null));s.set(Assign,'insertMany',async rows=>{inserted=rows;});
  try{
    let r=res();await handle('post','/assignments')({actor:admin,body},r);assert.match(r.data.message,/Select remedial sub-components/);
    r=res();await handle('post','/assignments')({actor:admin,body:{...body,subcomponentids:[id(2)]}},r);assert.equal(r.code,200);assert.equal(inserted[0].mode,'Remedial');assert.equal(inserted[0].kind,'pharmacy');
    r=res();await handle('post','/assignments')({actor:admin,body:{...body,subcomponentids:[id(2)],kind:'general'}},r);assert.equal(r.code,200);assert.equal(inserted[0].kind,'general');
    s.set(Structure,'findOne',()=>q({...structure,components:structure.components.slice(1)}));
    r=res();await handle('post','/assignments')({actor:admin,body:{...body,mode:'Regular'}},r);assert.match(r.data.message,/Select a component/);
    // a role with only the pharmacy page cannot create a general assignment
    s.set(Menu,'exists',async f=>f.path==='/pharmacy-marks-entry-assignment');s.set(extra,'hasPage',async()=>false);
    r=res();await handle('post','/assignments')({actor:faculty,body:{...body,kind:'general'}},r);assert.equal(r.code,403);
  }finally{s.restore();}
});
test('general structures are listed and created only through the general page',async()=>{
  const s=stub([[Structure,'find'],[Structure,'create'],[CourseMap,'find'],[Assign,'countDocuments'],[Menu,'exists'],[extra,'hasPage']]);let filter,saved;
  s.set(Structure,'find',f=>{filter=f;return q([]);});s.set(CourseMap,'find',()=>q([]));s.set(Assign,'countDocuments',async()=>0);s.set(Structure,'create',async d=>{saved=d;return {toObject:()=>d};});
  try{
    let r=res();await handle('get','/structures')({actor:admin,query:{kind:'general'},params:{}},r);assert.deepEqual(filter,{colid:30,kind:'general'});
    r=res();await handle('get','/structures')({actor:admin,query:{},params:{}},r);assert.deepEqual(filter,{colid:30,kind:{$ne:'general'}});
    r=res();await handle('post','/structures')({actor:admin,body:{kind:'general',name:'Lab',fullmarks:10,scaledfullmarks:10,components:[{name:'Practical',fullmarks:10,subcomponents:[{_id:id(4),name:'Exp',fullmarks:10,scaledmarks:10,questions:2}],remedial:{subcomponents:[{_id:id(5),name:'Exp',fullmarks:10,scaledmarks:10,questions:2}]}}]}},r);
    assert.equal(r.code,200);assert.equal(saved.kind,'general');assert.equal(saved.components[0].code,'C1');assert.equal(saved.components[0].remedial.subcomponents[0]._id,undefined);
    s.set(Menu,'exists',async f=>f.path==='/pharmacy-marks-structures');s.set(extra,'hasPage',async()=>false);
    r=res();await handle('get','/structures')({actor:faculty,query:{kind:'general'},params:{}},r);assert.equal(r.code,403);
  }finally{s.restore();}
});
test('remedial processing writes to the remedial results only, for students with remedial marks',async()=>{
  const s=stub([[Assign,'find'],[CourseMap,'findOne'],[Structure,'findOne'],[Roll,'find'],[Entry,'find'],[RemedialResult,'bulkWrite'],[RemedialResult,'find'],[RemedialResult,'deleteMany'],[Result,'bulkWrite']]);let ops,assignFilter;s.set(RemedialResult,'deleteMany',async()=>{});
  s.set(Assign,'find',f=>{assignFilter=f;return q([{academicyear:'2026-27',regulation:'R1',programcode:'BP',semester:'1',coursecode:'C1',course:'One',examcode:'EX1',structureid:id(9)}]);});
  s.set(CourseMap,'findOne',()=>q({structureid:id(9)}));s.set(Structure,'findOne',()=>q({...remStructure,fullmarks:100,components:remStructure.components.map(c=>c.code==='E'?c:{...c,fullmarks:0,subcomponents:[]})}));
  s.set(Roll,'find',()=>q([{regno:'R1',student:'A',attended:'Yes'},{regno:'R2',student:'B',attended:'Yes'}]));
  s.set(Entry,'find',()=>q([{regno:'R1',subcomponentid:id(1),total:20},{regno:'R1',subcomponentid:id(2),total:72},{regno:'R2',subcomponentid:id(1),total:70}]));
  s.set(RemedialResult,'bulkWrite',async o=>{ops=o;});s.set(RemedialResult,'find',()=>q([]));s.set(Result,'bulkWrite',async()=>{throw Error('regular results must not change');});
  try{
    const r=res();await handle('post','/process')({actor:admin,body:{academicyear:'2026-27',examcode:'EX1',programcode:'BP',semester:'1',mode:'Remedial'}},r);
    assert.equal(r.code,200,r.data?.message);assert.deepEqual(assignFilter.mode,'Remedial');assert.equal(r.data.mode,'Remedial');
    assert.deepEqual(ops.map(o=>o.updateOne.filter.regno),['R1']);
    const set=ops[0].updateOne.update.$set;assert.equal(set.mode,'Remedial');assert.deepEqual(set.components.map(c=>[c.code,c.obtained,c.actual]),[['E',40,90]]);
  }finally{s.restore();}
});

test('structure upload: checks rows, saves only whole structures of the page kind, in the actor colid',async()=>{
  const s=stub([[Structure,'distinct'],[Structure,'create'],[Menu,'exists'],[extra,'hasPage']]);const saved=[];
  s.set(Structure,'distinct',async(f,q)=>{assert.deepEqual([f,q],['name',{colid:30}]);return ['Old'];});s.set(Structure,'create',async d=>{saved.push(d);});s.set(extra,'hasPage',async()=>false);
  const row=x=>({name:'P1',fullmarks:'100',component:'E',componentmarks:'75',subcomponent:'Paper',subfullmarks:'75',questions:'10',...x}),I={component:'i',componentmarks:'25',subcomponent:'Test',subfullmarks:'30',scaledmarks:'25'};
  const rows=[row(),row(I),row({name:'P2'}),row({name:'old'}),row({name:'G',kind:'General',component:'Lab',componentmarks:'100',subfullmarks:'100'}),row({name:'P3',component:'Lab'})].map((r,i)=>({...r,rowNumber:i+2}));
  const post=async(path,actor,body)=>{const r=res();await handle('post',path)({actor,body},r);return r;};
  try{
    const c=await post('/structures/upload-check',admin,{kind:'pharmacy',rows});assert.equal(saved.length,0);const e=c.data.rows.map(r=>r.error);
    assert.deepEqual(e.slice(0,2),['','']);assert.match(e[2],/allocate 75 of 100/);assert.match(e[3],/already exists/);assert.match(e[4],/general structure. Upload it in General marks structures/);assert.match(e[5],/E, M, I and V/);assert.equal(c.data.rows[2].rowNumber,4);
    const r=await post('/structures/upload',admin,{kind:'pharmacy',rows,colid:1});assert.deepEqual(r.data.results.map(x=>x.status),['Saved','Saved','Failed','Failed','Failed','Failed']);
    assert.equal(saved.length,1);assert.deepEqual([saved[0].colid,saved[0].kind,saved[0].user],[30,'pharmacy','admin@test']);assert.deepEqual(saved[0].components.map(x=>[x.code,x.fullmarks]),[['E',75],['M',0],['I',25],['V',0]]);
    assert.equal((await post('/structures/upload',admin,{kind:'general',rows:[rows[4]]})).data.results[0].status,'Saved');assert.equal(saved[1].kind,'general');
    s.set(Structure,'create',async()=>{throw Object.assign(Error('dup'),{code:11000});});assert.equal((await post('/structures/upload',admin,{kind:'pharmacy',rows:rows.slice(0,2)})).data.results[1].error,'This name already exists');
    assert.equal((await post('/structures/upload',admin,{rows:[]})).code,400);
    s.set(Menu,'exists',async f=>f.path==='/general-marks-structures');assert.equal((await post('/structures/upload',faculty,{kind:'pharmacy',rows})).code,403);
  }finally{s.restore();}
});

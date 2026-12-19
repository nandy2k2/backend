const test=require('node:test'),assert=require('node:assert/strict');
const umd=require('./userManagementDashboard');
const actor={colid:30,email:'admin@test'};
test('summarise merges roles case-insensitively with user groups and allowed page counts',()=>{
  const master=[{_id:'1',name:'Faculty',description:'Teaching staff'},{_id:'2',name:'Librarian'},{_id:'3',name:'Sysadmin'}];
  const users=[
    {_id:{role:'Faculty',department:'Physics'},n:3},{_id:{role:'faculty',department:'Chemistry'},n:5},{_id:{role:'Faculty'},n:1},
    {_id:{role:'Student',department:'Science',program:'B Pharm'},n:40},{_id:{role:'Student',program:'B Arch'},n:10}
  ];
  const access=[{_id:{role:'Faculty',group:'LMS'},pages:12},{_id:{role:'FACULTY',group:'Exams'},pages:4}];
  const result=umd.summarise(master,users,access),by=Object.fromEntries(result.map(r=>[r.name,r]));
  assert.equal(result[0].name,'Student');
  assert.deepEqual(by.Student.groups,[{group:'B Pharm',count:40},{group:'B Arch',count:10}]);
  assert.equal(by.Faculty.users,9);assert.equal(by.Faculty.description,'Teaching staff');assert.equal(by.Faculty.pages,16);assert.equal(by.Faculty.menugroups,2);
  assert.deepEqual(by.Faculty.groups.map(g=>g.group),['Chemistry','Physics','Unassigned']);
  assert.equal(by.Librarian.users,0);assert.equal(by.Sysadmin.fullaccess,true);assert.equal(by.Faculty.fullaccess,false);
});
test('newUser fixes role and colid from the server and fills staff placeholders',()=>{
  const doc=umd.newUser('Librarian',{name:' Ravi ',email:'Ravi@Test.com',phone:'9876543210',password:'secret1',department:'Library',role:'Sysadmin',colid:99,regno:'HACK'},actor);
  assert.equal(doc.role,'Librarian');assert.equal(doc.colid,30);assert.equal(doc.email,'ravi@test.com');assert.equal(doc.name,'Ravi');
  assert.equal(doc.regno,'NA');assert.equal(doc.programcode,'NA');assert.equal(doc.status,1);assert.equal(doc.department,'Library');
  assert.throws(()=>umd.newUser('Librarian',{name:'R',email:'r@t.com',phone:'9876543210',password:'secret1'},actor),/department/);
  assert.equal(umd.newUser('Librarian',{name:'R',email:'r@t.com',phone:'9876543210',password:'secret1',department:'Library',institution:' Main Campus '},actor).institution,'Main Campus');
  assert.equal(umd.newUser('Librarian',{name:'R',email:'r@t.com',phone:'9876543210',password:'secret1',department:'Library'},actor).institution,undefined);
});
test('newUser requires student academic fields and keeps them',()=>{
  const base={name:'Asha',email:'asha@t.com',phone:'9876543210',password:'secret1'};
  assert.throws(()=>umd.newUser('student',base,actor),/enrollment/);
  const doc=umd.newUser('student',{...base,regno:'S1',program:'B Pharm',programcode:'BP',admissionyear:'2026',semester:'1',department:'x',institution:'Typed College'},actor);
  assert.equal(doc.institution,'Typed College');assert.equal(doc.role,'Student');assert.equal(doc.regno,'S1');assert.equal(doc.programcode,'BP');assert.equal(doc.section,'A');assert.equal(doc.department,'B Pharm');
});
test('newUser rejects bad email, phone and short passwords',()=>{
  const ok={name:'A',email:'a@t.com',phone:'9876543210',password:'secret1',department:'D'};
  assert.throws(()=>umd.newUser('Faculty',{...ok,email:'nope'},actor),/email/);
  assert.throws(()=>umd.newUser('Faculty',{...ok,phone:'12'},actor),/phone/);
  assert.throws(()=>umd.newUser('Faculty',{...ok,password:'123'},actor),/Password/);
  assert.throws(()=>umd.newUser('Faculty',{...ok,name:{$gt:''}},actor),/Invalid/);
});
test('student role uses student menu scopes, not menuaccess rows',()=>{
  const result=umd.summarise([],[{_id:{role:'Student',program:'B Pharm'},n:5}],[{_id:{role:'Student',group:'X'},pages:9}],[{_id:{academicyear:'2026-27',programcode:'BP'},pages:12},{_id:{academicyear:'2025-26',programcode:'BP'},pages:10}]);
  const s=result.find(r=>r.name==='Student');assert.equal(s.studentmenus,2);assert.equal(s.pages,22);
});
test('reserved and app-controlled role names',()=>{
  for(const n of ['Student','all',' Sysadmin '])assert.equal(umd.reserved(n),true);assert.equal(umd.reserved('Admin'),false);
  assert.equal(umd.appControlled('ALL'),true);assert.equal(umd.appControlled('Student'),false);
});
test('studentScopes lists years newest first and programs per year',()=>{
  const r=umd.studentScopes([{academicyear:'2025-26',programcode:'BP',program:''},{academicyear:'2025-26',programcode:'BP',program:'B Pharm'},{academicyear:'2026-27',programcode:'BA',program:'B Arch'},{academicyear:'2026-27',programcode:'NA'}]);
  assert.deepEqual(r.years,['2026-27','2025-26']);assert.equal(r.programs.find(p=>p.programcode==='BP').program,'B Pharm');assert.equal(r.programs.length,2);
});

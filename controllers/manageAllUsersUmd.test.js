const test=require('node:test'),assert=require('node:assert/strict'),jwt=require('jsonwebtoken');
process.env.JWT_SECRET=process.env.JWT_SECRET||'test-secret';
const router=require('./manageAllUsers'),User=require('../Models/user'),Menu=require('../Models/menuaccessds');
const q=v=>({select(){return this;},sort(){return this;},skip(){return this;},limit(){return this;},lean:async()=>v,then(r,j){return Promise.resolve(v).then(r,j);}});
const handle=(method,path)=>router.stack.find(l=>l.route?.path===path&&l.route.methods[method]).route.stack[0].handle;
const res=()=>({code:200,headers:{},set(){return this;},status(c){this.code=c;return this;},sendStatus(c){this.code=c;return this;},json(d){this.data=d;return this;}});
const token=jwt.sign({user:'admin@test',colid:30},process.env.JWT_SECRET);
const req=(extra)=>({get:()=> 'Bearer '+token,query:{},body:{},...extra});
test('adding a user uses the actor colid and the role from the request, refusing duplicates',async()=>{
  const originals=[User.findOne,User.exists,User.create,User.findById,User.distinct,Menu.distinct];let created;
  User.findOne=()=>q({colid:30,email:'admin@test',role:'All'});
  const RoleModel=require('mongoose').models.usermanagementrole,origRole=[RoleModel.exists,RoleModel.find];
  RoleModel.exists=async()=>true;RoleModel.find=()=>q([{name:'Librarian'}]);
  User.exists=async f=>f.email?false:true;User.create=async d=>{created=d;return {_id:'U1'};};User.findById=()=>q({_id:'U1',name:'Ravi'});
  try{
    let r=res();await handle('post','/umd/users')(req({body:{role:'Librarian',draft:{name:'Ravi',email:'ravi@t.com',phone:'9876543210',password:'secret1',department:'Library',colid:1}}}),r);
    assert.equal(r.code,200);assert.equal(created.colid,30);assert.equal(created.role,'Librarian');
    User.exists=async()=>true;r=res();await handle('post','/umd/users')(req({body:{role:'Librarian',draft:{name:'Ravi',email:'ravi@t.com',phone:'9876543210',password:'secret1',department:'Library'}}}),r);
    assert.equal(r.code,409);
  }finally{[User.findOne,User.exists,User.create,User.findById,User.distinct,Menu.distinct]=originals;[RoleModel.exists,RoleModel.find]=origRole;}
});
test('students and users without page access are refused',async()=>{
  const original=[User.findOne,Menu.exists];
  try{
    User.findOne=()=>q({colid:30,email:'admin@test',role:'Student'});let r=res();await handle('get','/umd/roles')(req(),r);assert.equal(r.code,403);
    User.findOne=()=>q({colid:30,email:'admin@test',role:'Clerk'});Menu.exists=async()=>false;
    const extra=require('../services/additionalAccess'),orig=extra.hasPage;extra.hasPage=async()=>false;
    r=res();await handle('get','/umd/users')(req({query:{role:'Faculty'}}),r);assert.equal(r.code,403);extra.hasPage=orig;
  }finally{[User.findOne,Menu.exists]=original;}
});
test('user list is scoped to the actor colid and selected role',async()=>{
  const original=[User.findOne,User.find,User.countDocuments];let filter;
  User.findOne=()=>q({colid:30,email:'admin@test',role:'Sysadmin'});User.find=f=>{filter=f;return q([{_id:'1',name:'A'}]);};User.countDocuments=async()=>1;
  try{const r=res();await handle('get','/umd/users')(req({query:{role:'Faculty',search:'a.b'}}),r);
    assert.equal(r.code,200);assert.equal(filter.colid,30);assert.ok(filter.role.test('faculty'));assert.ok(!filter.role.test('faculty2'));assert.equal(r.data.total,1);assert.ok(filter.$or[0].name.test('a.b'));assert.ok(!filter.$or[0].name.test('axb'));}
  finally{[User.findOne,User.find,User.countDocuments]=original;}
});
test('built-in roles cannot be added and All/Sysadmin/Student menu access cannot be saved through menu2',async()=>{
  const original=[User.findOne];const RoleModel=require('mongoose').models.usermanagementrole,origCreate=RoleModel.create;let created=false;
  User.findOne=()=>q({colid:30,email:'admin@test',role:'All'});RoleModel.create=async()=>{created=true;};
  try{
    for(const name of ['All','sysadmin',' SYSADMIN ']){const r=res();await handle('post','/roles')(req({body:{name}}),r);assert.equal(r.code,400);assert.match(r.data.message,/built-in/);}
    let r=res();await handle('post','/roles')(req({body:{name:'Student'}}),r);assert.equal(r.code,400);
    assert.equal(created,false);
    for(const role of ['All','Sysadmin']){r=res();await handle('post','/menu2')(req({body:{role,pages:[{menugroup:'G',title:'T',path:'/t',access:'Allow'}]}}),r);assert.equal(r.code,400);assert.match(r.data.message,/controlled by the app/);}
    r=res();await handle('post','/menu2')(req({body:{role:'Student',pages:[{menugroup:'G',title:'T',path:'/t',access:'Allow'}]}}),r);assert.equal(r.code,400);assert.match(r.data.message,/Student menu management/);
  }finally{[User.findOne]=original;RoleModel.create=origCreate;}
});
test('student menu save adds and removes rules only inside the actor colid, year and program',async()=>{
  const StudentMenu=require('../Models/studentcustommenuds'),original=[User.findOne,StudentMenu.deleteMany,StudentMenu.bulkWrite];let deleted,ops;
  User.findOne=()=>q({colid:30,email:'admin@test',role:'Sysadmin'});StudentMenu.deleteMany=async f=>{deleted=f;};StudentMenu.bulkWrite=async o=>{ops=o;};
  try{
    let r=res();await handle('post','/umd/student-menu')(req({body:{colid:99,academicyear:'2026-27',programcode:'BP',program:'B Pharm',add:[{path:'/studentdashboard',title:'Student Dashboard',menugroup:'Dashboard',order:0}],remove:['/old']}}),r);
    assert.equal(r.code,200);assert.deepEqual(deleted,{colid:30,academicyear:'2026-27',programcode:'BP',path:{$in:['/old']}});
    const u=ops[0].updateOne;assert.deepEqual(u.filter,{colid:30,academicyear:'2026-27',programcode:'BP',path:'/studentdashboard'});assert.equal(u.update.$setOnInsert.colid,30);assert.equal(u.update.$setOnInsert.status1,'Active');
    r=res();await handle('post','/umd/student-menu')(req({body:{academicyear:'2026-27',add:[{path:'/x',title:'X',menugroup:'G'}]}}),r);assert.equal(r.code,400);
    r=res();await handle('post','/umd/student-menu')(req({body:{academicyear:'2026-27',programcode:'BP',add:[{path:'javascript:alert(1)',title:'X',menugroup:'G'}]}}),r);assert.equal(r.code,400);
  }finally{[User.findOne,StudentMenu.deleteMany,StudentMenu.bulkWrite]=original;}
});
test('user options list institutions from the colid-scoped master',async()=>{
  const Institution=require('../Models/institutions'),original=[User.findOne,User.distinct,User.aggregate,Institution.distinct];let filter;
  User.findOne=()=>q({colid:30,email:'admin@test',role:'All'});User.distinct=async()=>[];User.aggregate=async()=>[];
  Institution.distinct=async(field,f)=>{filter={field,...f};return ['Main Campus',' City College ','','Main Campus',null];};
  try{const r=res();await handle('get','/umd/user-options')(req(),r);
    assert.deepEqual(filter,{field:'institutionname',colid:30});assert.deepEqual(r.data.institutions,['City College','Main Campus']);
  }finally{[User.findOne,User.distinct,User.aggregate,Institution.distinct]=original;}
});

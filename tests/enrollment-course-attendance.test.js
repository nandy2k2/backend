const test=require('node:test'),assert=require('node:assert/strict');
const Course=require('../Models/regulationcoursemapds'),Group=require('../Models/neplmsenrollmentgroupds'),Timetable=require('../Models/neplmstimetableds'),Attendance=require('../Models/neplmsattendanceds'),Otp=require('../Models/neplmsattendanceotpds'),Member=require('../Models/neplmsenrollmentgroupstudentds'),User=require('../Models/user'),Task=require('../Models/academicnewtaskds');
const mapping=require('../services/enrollmentCourseMapping');
const timetable=require('../controllers/neplmsctlrds'),attendance=require('../controllers/neplmsattendancectlrds');
const course={_id:'507f1f77bcf86cd799439011',colid:42,academicyear:'2026-27',regulation:'R1',program:'Science',programcode:'BSC',semester:'1',course:'Mathematics',coursecode:'M1'};
const group={_id:'507f1f77bcf86cd799439012',colid:42,groupname:'Group A',academicyear:'2026-27',regulation:'R1'};
const klass={_id:'507f1f77bcf86cd799439013',...course,coursemapid:course._id,enrollmentgroupid:group._id,enrollmentgroup:'Group A',classdate:new Date().toISOString().slice(0,10),classtime:'00:00-23:59',timezone:'UTC',facultyemail:'faculty@test'};
klass._id='507f1f77bcf86cd799439013';
const chain=value=>({select(){return this;},limit(){return this;},sort(){return this;},lean:async()=>value});
const response=()=>({code:200,status(n){this.code=n;return this;},json(value){this.data=value;}});
function masters(t){t.mock.method(Group,'findOne',q=>chain(q.colid===42?group:null));t.mock.method(Course,'find',()=>chain([course]));}
test('enrollment mapping resolves course from the institution master and group academic context',async t=>{
 masters(t);const find=t.mock.method(Course,'find',q=>{assert.equal(q.colid,42);assert.equal(q.academicyear,'2026-27');assert.equal(q.regulation,'R1');assert.equal(q._id,course._id);return chain([course]);});
 const result=await mapping.mapEnrollmentCourse({...klass,course:'Spoofed',coursemapid:course._id});assert.equal(result.course,'Mathematics');assert.equal(result.coursecode,'M1');assert.equal(find.mock.calls.length,1);
 await assert.rejects(()=>mapping.mapEnrollmentCourse({...klass,coursecode:''}),/Select a course/);await assert.rejects(()=>mapping.mapEnrollmentCourse({...klass,colid:99}),/not found/);
});
test('manual and bulk timetable saves retain course mapping and reject blank courses without changing regular timetable behavior',async t=>{
 masters(t);const writes=[];t.mock.method(Timetable,'create',async payload=>{writes.push(payload);return payload;});
 let res=response();await timetable.createTimetable({body:{...klass}},res);assert.equal(res.data.data.course,'Mathematics');assert.equal(res.data.data.coursecode,'M1');assert.equal(res.data.data.programcode,'BSC');
 res=response();await timetable.bulkCreateTimetable({body:{colid:42,user:'faculty@test',items:[klass,{...klass,coursecode:''}]}},res);assert.equal(res.data.saved,1);assert.equal(res.data.errors.length,1);assert.match(res.data.errors[0].message,/Select a course/);
 res=response();await timetable.createTimetable({body:{...klass,enrollmentgroupid:undefined,coursecode:'LEGACY'}},res);assert.equal(res.data.data.coursecode,'LEGACY');assert.equal(writes.length,3);
});
test('manual enrollment attendance uses persisted class course, retains member program and appears in course report',async t=>{
 t.mock.method(Timetable,'findOne',q=>{assert.equal(q.colid,42);return chain(klass);});t.mock.method(Attendance,'find',()=>chain([]));t.mock.method(Task,'updateMany',async()=>({}));let saved;
 t.mock.method(Attendance,'findOneAndUpdate',async(q,payload)=>{saved=payload;assert.equal(q.type,'Enrollment');return payload;});
 const res=response();await attendance.saveAttendance({body:{colid:42,type:'Enrollment',classInfo:{_id:klass._id,course:'Wrong',coursecode:'WRONG'},students:[{_id:'student',regno:'R1',program:'Commerce',programcode:'BCOM',semester:'3',attendance:1}]}},res);
 assert.equal(res.data.saved,1);assert.equal(saved.coursecode,'M1');assert.equal(saved.course,'Mathematics');assert.equal(saved.programcode,'BCOM');assert.equal(saved.semester,'3');
 t.mock.method(Attendance,'find',query=>{assert.equal(query.coursecode,'M1');assert.equal(query.type,undefined);return chain([saved]);});const report=response();await attendance.getStudentwiseAttendanceReport({query:{colid:42,coursecode:'M1'}},report);assert.equal(report.data.rows[0].present,1);
});
test('enrollment OTP sessions and submissions carry the same course code and one-minute validity',async t=>{
 t.mock.method(Timetable,'findOne',()=>chain(klass));t.mock.method(Otp,'updateMany',async()=>({}));let session;
 t.mock.method(Otp,'create',async payload=>{session={_id:'otp1',...payload};return session;});const created=response();await attendance.createEnrollmentAttendanceOtp({body:{colid:42,classInfo:{_id:klass._id}}},created);
 assert.equal(session.course,'Mathematics');assert.equal(session.coursecode,'M1');assert.ok(new Date(session.validtill)-new Date(session.validfrom)<=60000);
 t.mock.method(Otp,'findOne',()=>chain(session));t.mock.method(User,'findOne',()=>chain({_id:'student',regno:'R1',email:'student@test'}));t.mock.method(Member,'findOne',()=>chain({studentid:'student',regno:'R1',program:'Commerce',programcode:'BCOM',semester:'3'}));t.mock.method(Task,'updateMany',async()=>({}));let saved;t.mock.method(Attendance,'findOneAndUpdate',async(q,payload)=>{saved=payload;return payload;});
 const res=response();await attendance.submitStudentEnrollmentOtp({body:{colid:42,sessionid:'otp1',regno:'R1',otp:session.otps[0]}},res);assert.equal(res.data.success,true);assert.equal(saved.coursecode,'M1');assert.equal(saved.programcode,'BCOM');assert.equal(saved.type,'Enrollment');assert.equal(saved.attendance,1);
});
test('legacy unmapped enrollment classes cannot silently create course-less attendance',async t=>{t.mock.method(Timetable,'findOne',()=>chain({...klass,coursecode:''}));await assert.rejects(()=>mapping.enrollmentClass(42,{_id:klass._id}),/Assign a course/);});

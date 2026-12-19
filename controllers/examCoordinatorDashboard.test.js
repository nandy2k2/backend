const test=require('node:test'),assert=require('node:assert/strict');
const router=require('./examCoordinatorDashboard'),logic=require('../services/examCoordinatorDashboard');
const Assignment=require('../Models/conductexamcoordinatords'),Exam=require('../Models/conductexamds'),Marks=require('../Models/examinationmodel2marksds'),Component=require('../Models/exammodel2componentmarksds'),Allocation=require('../Models/conductexamcomponentallocationds'),Pass=require('../Models/passmarksconfigurationds'),Grade=require('../Models/gradeconfigurationds'),Log=require('../Models/examcoordinatorprocessinglogds');
const aid='507f1f77bcf86cd799439011',mid='507f1f77bcf86cd799439012';
const academic={academicyear:'2026',regulation:'R',programcode:'BP'},a={_id:aid,...academic,program:'B Pharm'};
const actor={_id:'staff',colid:30,email:'coord@test',role:'All'};
const q=rows=>({select(){return this;},sort(){return this;},lean:async()=>rows,then(resolve,reject){return Promise.resolve(rows).then(resolve,reject);}});
const res=()=>({code:200,status(code){this.code=code;return this;},json(data){this.data=data;}});
const handle=path=>router.stack.find(l=>l.route?.path===path).route.stack[0].handle;
test('New entry derives context from assignment and cannot change scope or eligibility',async()=>{
 const Fee=require('../Models/conductexamfeeds'),Course=require('../Models/conductexamcourseds'),User=require('../Models/user'),Roll=require('../Models/conductexamrollds');
 const originals=[Assignment.findOne,Exam.findOne,Course.findOne,Fee.create,User.findOne,Roll.create];let payload;
 Assignment.findOne=()=>q(a);Exam.findOne=()=>q({examname:'Exam',programcode:'BP',regulation:'R'});
 Course.findOne=filter=>{assert.equal(filter.colid,30);assert.equal(filter.examcode,'E');return q({_id:mid,semester:'1',course:'Course',coursecode:'C',type:'Major',subject:'Subject'});};
 Fee.create=async doc=>{payload=doc;return {_id:mid};};User.findOne=filter=>{assert.equal(filter.role,'Student');assert.equal(filter.colid,30);assert.equal(filter.programcode,'BP');return q({name:'Alice',regno:'S1',semester:'1'});};Roll.create=async doc=>{payload=doc;return {_id:mid};};
 const req=kind=>({actor,query:{},body:{assignmentid:aid,examcode:'E',kind,courseid:mid,studentid:mid,draft:{regularfee:'500',colid:999,programcode:'OTHER',fees:'Yes',paymentstatus:'Paid',admitcardeligible:'Yes'}}});
 try{let response=res();await handle('/entry')(req('fees'),response);assert.equal(response.code,200);assert.equal(payload.colid,30);assert.equal(payload.programcode,'BP');assert.equal(payload.regularfee,500);assert.equal(payload.examcode,'E');
 response=res();await handle('/entry')(req('roll'),response);assert.equal(response.code,200);assert.equal(payload.fees,'No');assert.equal(payload.admitcardeligible,'No');assert.equal(payload.paymentstatus,'Unlinked');assert.equal(payload.student,'Alice');
 Course.findOne=()=>q(null);response=res();await handle('/entry')(req('fees'),response);assert.equal(response.code,400);assert.match(response.data.message,/selected context/);
 }finally{[Assignment.findOne,Exam.findOne,Course.findOne,Fee.create,User.findOne,Roll.create]=originals;}
});
test('each action verifies assignment ownership and record scope; interim transfer upserts regular marks and preserves identifiers',async()=>{
 const originals=[Assignment.findOne,Exam.findOne,Component.find,Allocation.find,Pass.find,Grade.find,Marks.findOne,Marks.findOneAndUpdate,Log.create];let writes=0,last,logs=[];
 Assignment.findOne=filter=>{assert.equal(filter.colid,30);assert.ok(filter.facultyemail.test('coord@test'));assert.ok(!filter.facultyemail.test('other@test'));return q(filter._id===aid?a:null);};
 Exam.findOne=filter=>{assert.equal(filter.academicyear,'2026');return q({examname:'Exam',programcode:'BP',regulation:'R',type:'Regular'});};
 const rows=[{_id:'A',colid:30,...academic,examcode:'E',semester:'1',coursecode:'C',course:'Course',student:'Alice',regno:'S1',componenttype:'Theory',assessmentcomponent:'Paper',approvalstatus:'Approved',maxmarks:60,marksobtained:45,credits:4},{_id:'B',colid:30,...academic,examcode:'E',semester:'1',coursecode:'C',course:'Course',student:'Alice',regno:'S1',componenttype:'Practical',assessmentcomponent:'Lab',approvalstatus:'Approved',maxmarks:40,marksobtained:30,credits:4}];
 const check=filter=>{assert.equal(filter.colid,30);assert.equal(filter.regulation,'R');assert.equal(filter.programcode,'BP');assert.equal(filter.examcode,'E');};
 Component.find=filter=>{check(filter);return q(rows);};Allocation.find=filter=>{check(filter);return q([]);};Pass.find=()=>q([]);Grade.find=()=>q([]);
 Marks.findOne=filter=>{check(filter);return q({abcid:'ABC123',examrollno:'ROLL123',examseatno:'SEAT1'});};
 Marks.findOneAndUpdate=async(filter,update,options)=>{check(filter);assert.equal(options.upsert,true);assert.equal(filter.attempt,1);writes++;last=update.$set;return {_id:mid};};
 Log.create=async doc=>{const row={...doc,_id:'LOG',async save(){}};logs.push(row);return row;};
 const req=extra=>({actor,query:{},body:{assignmentid:aid,examcode:'E',action:'transfer',colid:999,...extra}});
 try{
  let response=res();await handle('/process')(req({assignmentid:mid}),response);assert.equal(response.code,403);assert.equal(writes,0);
  let group=logic.interim(rows)[0];response=res();await handle('/process')(req({groups:[{key:group.key,fingerprint:group.fingerprint}]}),response);assert.equal(response.data.updated,1);assert.equal(last.colid,30);assert.equal(last.theorymarks,60);assert.equal(last.practicaltotal,40);assert.equal(last.overallobtained,75);assert.equal(last.overallgrade,'A');assert.equal(last.gpa,32);assert.equal(last.abcid,'ABC123');assert.equal(last.examrollno,'ROLL123');assert.equal(logs.at(-1).recordids[0],mid);
  response=res();await handle('/process')(req({groups:[{key:group.key,fingerprint:group.fingerprint}]}),response);assert.equal(response.data.updated,1);assert.equal(writes,2);
  rows[0].marksobtained=46;response=res();await handle('/process')(req({groups:[{key:group.key,fingerprint:group.fingerprint}]}),response);assert.equal(response.data.updated,0);assert.match(response.data.errors[0].message,/changed/);assert.equal(writes,2);
 }finally{[Assignment.findOne,Exam.findOne,Component.find,Allocation.find,Pass.find,Grade.find,Marks.findOne,Marks.findOneAndUpdate,Log.create]=originals;}
});
test('percentage/final processing reuse existing routines but cannot escape selected regulation and row IDs',async()=>{
 const originals=[Assignment.findOne,Exam.findOne,Marks.find,Marks.updateOne,Log.create];let writes=[];const mark={_id:mid,colid:30,...academic,examcode:'E',theorymarks:60,theoryobtained:45,practicaltotal:40,practicalmarks:30,overallgrade:'F',toObject(){return {...this};}};
 Assignment.findOne=()=>q(a);Exam.findOne=()=>q({examname:'Exam',programcode:'BP',regulation:'R'});
 Marks.find=filter=>{if(filter.$and){assert.equal(filter.$and[1].colid,30);assert.equal(filter.$and[1].regulation,'R');assert.deepEqual(filter.$and[1]._id.$in,[mid]);}else{assert.equal(filter.colid,30);assert.equal(filter.regulation,'R');}return q([mark]);};
 Marks.updateOne=async(filter,update)=>{assert.equal(String(filter._id),mid);assert.equal(filter.colid,30);writes.push(update.$set);return {modifiedCount:1};};Log.create=async doc=>({...doc,_id:'LOG',async save(){}});
 const req=action=>({actor,query:{},body:{assignmentid:aid,examcode:'E',action,ids:[mid],component:'Overall'}});
 try{
  let response=res();await handle('/process')(req('percentage'),response);assert.equal(response.data.updated,1);assert.equal(writes[0].overallpercentage,75);
  response=res();await handle('/process')(req('final'),response);assert.equal(response.data.updated,1);assert.equal(writes[1].status,'Fail');
  mark.overallgrade='';response=res();await handle('/process')(req('final'),response);assert.equal(response.data.updated,0);assert.equal(response.data.skipped.length,1);assert.equal(writes.length,2);
 }finally{[Assignment.findOne,Exam.findOne,Marks.find,Marks.updateOne,Log.create]=originals;}
});
test('grading template processing uses the assigned year and the same scoped record IDs',async()=>{
 const Template=require('../Models/exammodel2gradingtemplateds'),Detail=require('../Models/exammodel2gradingtemplatedetailds');
 const originals=[Assignment.findOne,Exam.findOne,Template.exists,Detail.find,Marks.find,Log.create];let saves=0;
 const mark={_id:mid,theoryobtained:75,practicalmarks:0,overallobtained:75,overalltotalmarks:100,credit:4,overallgrade:'',async save(){saves++;},toObject(){return {...this};}};
 Assignment.findOne=()=>q(a);Exam.findOne=()=>q({examname:'Exam',programcode:'BP',regulation:'R'});
 Template.exists=async filter=>{assert.equal(filter.colid,30);assert.equal(filter.academicyear,'2026');return true;};
 Detail.find=filter=>{assert.equal(filter.colid,30);return q([{frommarks:70,tomarks:80,grade:'A',gradepoint:8}]);};
 Marks.find=filter=>{if(filter.$and){assert.equal(filter.$and[1].regulation,'R');assert.deepEqual(filter.$and[1]._id.$in,[mid]);}return q([mark]);};Log.create=async doc=>({...doc,_id:'LOG',async save(){}});
 try{const response=res();await handle('/process')({actor,query:{},body:{assignmentid:aid,examcode:'E',action:'grade',ids:[mid],templateid:mid,component:'Overall',colid:999}},response);assert.equal(response.data.updated,1);assert.equal(saves,1);assert.equal(mark.overallgrade,'A');assert.equal(mark.gpa,32);}finally{[Assignment.findOne,Exam.findOne,Template.exists,Detail.find,Marks.find,Log.create]=originals;}
});

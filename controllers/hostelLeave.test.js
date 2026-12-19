const test=require('node:test'),assert=require('node:assert/strict');
const mongoose=require('mongoose'),jwt=require('jsonwebtoken'),{Readable}=require('node:stream');
const router=require('./hostelLeave'),sessionService=require('../services/linkedInstitutionSession');
const {Workflow,Application,Upload,Lock}=require('../Models/hostelleaveds');
const User=require('../Models/user'),Assignment=require('../Models/hostelbedassignmentmapds'),Notification=require('../Models/userinboxnotification');
const sid='507f1f77bcf86cd799439011',aid='507f1f77bcf86cd799439012',bid='507f1f77bcf86cd799439013',fid='507f1f77bcf86cd799439014',rid='507f1f77bcf86cd799439015';
const chain=value=>({select(){return this;},session(){return this;},sort(){return this;},skip(){return this;},limit(){return this;},lean:async()=>value});
const response=()=>({statusCode:200,set(){return this;},status(code){this.statusCode=code;return this;},sendStatus(code){this.statusCode=code;return this;},json(data){this.data=data;return this;}});
const handler=path=>router.stack.find(l=>l.route?.path===path).route.stack[0].handle;
const student={_id:sid,colid:30,name:'Alice',email:'alice@test',role:'Student',status:1,regno:'S1',academicyear:'2026',programcode:'BP',semester:'1'};
test('save requires owned parent consent, captures server profile/route, and repeat keys do not create duplicates',async()=>{
  const originals=[jwt.verify,sessionService.actor,mongoose.startSession,User.findOne,User.find,Application.init,Application.findOne,Application.exists,Application.prototype.save,Workflow.findOne,Workflow.updateOne,Upload.find,Lock.updateOne,Assignment.findOne,Notification.create];
  let saved=null,writes=0,notifications=[];
  jwt.verify=()=>({});sessionService.actor=async()=>student;User.findOne=()=>chain(student);
  User.find=q=>{assert.equal(q.colid,30);return chain([{_id:aid,name:'Warden',email:'warden@test',role:'Faculty',status:1}]);};
  mongoose.startSession=async()=>({withTransaction:async fn=>fn(),async endSession(){}});Application.init=async()=>{};Lock.updateOne=async()=>({matchedCount:1});
  Application.findOne=q=>{assert.equal(q.colid,30);assert.equal(q.studentid,sid);return {session:async()=>saved};};Application.exists=()=>({session:async()=>false});
  Application.prototype.save=async function(){writes++;saved=this;return this;};
  Workflow.findOne=q=>{assert.equal(q.colid,30);assert.equal(q.active,'Yes');return chain({_id:rid,name:'Hostel leave flow',revision:0,levels:[{userid:aid,title:'Warden approval'}]});};Workflow.updateOne=async()=>({matchedCount:1});
  Upload.find=q=>{assert.equal(q.colid,30);assert.equal(q.ownerid,sid);assert.equal(q.kind,'consent');assert.equal(q.requestkey,'K');return chain([{_id:fid,name:'Consent.pdf',url:'https://bucket.example/consent.pdf'}]);};
  Assignment.findOne=q=>{assert.equal(q.colid,30);return chain(null);};Notification.create=async row=>notifications.push(row);
  const req=body=>({get:()=>'',body:{requestkey:'K',from:'2026-12-20',to:'2026-12-22',reason:'Home visit',details:'Family visit',submit:true,documents:[],parentconsent:[fid],colid:999,studentid:bid,student:'Forged',levels:[{userid:bid}],...body}});
  try{
    let res=response();await handler('/save')(req({parentconsent:[]}),res);assert.equal(res.statusCode,400);assert.match(res.data.message,/parent consent/);assert.equal(writes,0);
    res=response();await handler('/save')(req({}),res);assert.equal(res.statusCode,200);assert.equal(saved.colid,30);assert.equal(String(saved.studentid),sid);assert.equal(saved.student,'Alice');assert.equal(saved.status,'Pending approval');assert.equal(saved.levels[0].userid,aid);assert.equal(saved.days,3);assert.equal(saved.parentconsent.length,1);assert.equal(notifications[0].recipient,'warden@test');assert.equal(writes,1);
    res=response();await handler('/save')(req({}),res);assert.equal(writes,1);assert.match(res.data.message,/already saved/);
    res=response();await handler('/save')(req({id:String(saved._id),revision:saved.revision}),res);assert.equal(res.statusCode,409);assert.equal(writes,1);
  }finally{[jwt.verify,sessionService.actor,mongoose.startSession,User.findOne,User.find,Application.init,Application.findOne,Application.exists,Application.prototype.save,Workflow.findOne,Workflow.updateOne,Upload.find,Lock.updateOne,Assignment.findOne,Notification.create]=originals;}
});
test('reviews persist comments/files, advance exactly one level and finalize without touching hostel or attendance',async()=>{
  const originals=[jwt.verify,sessionService.actor,mongoose.startSession,User.findOne,Application.findOne,Upload.find,Notification.create];
  let actor={_id:aid,colid:30,name:'Warden',email:'warden@test',role:'Sysadmin',status:1},saves=0;
  const row={_id:rid,colid:30,studentid:sid,email:'alice@test',status:'Pending approval',step:0,attempt:1,revision:0,levels:[{userid:aid,email:'warden@test'},{userid:bid,email:'final@test'}],history:[],toObject(){return {...this};},async save(){saves++;}};
  jwt.verify=()=>({});sessionService.actor=async()=>actor;User.findOne=()=>chain(actor);mongoose.startSession=async()=>({withTransaction:async fn=>fn(),async endSession(){}});
  Application.findOne=q=>{assert.equal(q.colid,30);return {session:async()=>row};};
  Upload.find=q=>{assert.equal(q.kind,'review');assert.equal(q.ownerid,aid);assert.equal(String(q.applicationid),rid);return chain([{_id:fid,name:'Review.pdf',url:'https://bucket.example/review.pdf'}]);};Notification.create=async()=>{};
  const req=b=>({get:()=>'',body:{id:rid,revision:row.revision,decision:'Approved',comments:'Checked parent consent',documents:[],...b}});
  try{
    let res=response();await handler('/review')(req({documents:[fid]}),res);assert.equal(res.statusCode,200);assert.equal(row.status,'Pending approval');assert.equal(row.currentreviewerid,bid);assert.equal(row.history[0].documents.length,1);assert.equal(res.data.canreview,false);
    res=response();await handler('/review')(req({revision:0}),res);assert.equal(res.statusCode,409);assert.equal(saves,1);
    actor={...actor,_id:bid,email:'final@test'};res=response();await handler('/review')(req({}),res);assert.equal(row.status,'Approved');assert.equal(row.history.length,2);assert.equal(saves,2);
    res=response();await handler('/review')(req({}),res);assert.equal(res.statusCode,400);assert.equal(saves,2);
  }finally{[jwt.verify,sessionService.actor,mongoose.startSession,User.findOne,Application.findOne,Upload.find,Notification.create]=originals;}
});
test('student reads are identity scoped and students cannot open staff reports',async()=>{
  const originals=[jwt.verify,sessionService.actor,User.findOne,Application.find];jwt.verify=()=>({});sessionService.actor=async()=>student;User.findOne=()=>chain(student);
  Application.find=q=>{assert.equal(q.colid,30);assert.equal(q.studentid,sid);return chain([]);};
  try{let res=response();await handler('/mine')({get:()=>'',query:{studentid:bid,colid:999}},res);assert.equal(res.statusCode,200);res=response();await handler('/search')({get:()=>'',query:{view:'report'},body:{}},res);assert.equal(res.statusCode,403);}finally{[jwt.verify,sessionService.actor,User.findOne,Application.find]=originals;}
});
test('AWS upload records consent ownership and download signing rejects another student',async()=>{
  const AWS=require('aws-sdk'),Config=require('../Models/awsconfig');
  const originals=[jwt.verify,sessionService.actor,User.findOne,Application.findOne,Application.exists,Config.findOne,Upload.create,Upload.findOne,AWS.S3];let stored,puts=0,signed=0;
  jwt.verify=()=>({});sessionService.actor=async()=>student;User.findOne=()=>chain(student);Application.findOne=()=>chain(null);Application.exists=async()=>false;
  Config.findOne=q=>{assert.equal(q.colid,30);return chain({bucket:'test-bucket',region:'ap-south-1',username:'test-key',password:'test-secret'});};
  AWS.S3=class {putObject(params){puts++;assert.ok(params.Key.startsWith('30/hostel-leave/'));assert.equal(params.ContentType,'application/pdf');return {promise:async()=>({})};}deleteObject(){return {promise:async()=>({})};}async getSignedUrlPromise(action,params){signed++;assert.equal(params.Expires,300);assert.equal(params.Bucket,'test-bucket');return 'https://signed.example/file';}};
  Upload.create=async row=>{stored={...row,_id:fid};return stored;};Upload.findOne=q=>{assert.equal(q.colid,30);return chain(stored);};
  try{
    const boundary='test-hostel-leave';const body=`--${boundary}\r\nContent-Disposition: form-data; name="kind"\r\n\r\nconsent\r\n--${boundary}\r\nContent-Disposition: form-data; name="requestkey"\r\n\r\nK\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="consent.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-test\r\n--${boundary}--\r\n`;
    const req=Readable.from([Buffer.from(body)]);Object.assign(req,{headers:{'content-type':`multipart/form-data; boundary=${boundary}`,'content-length':String(Buffer.byteLength(body))},method:'POST',query:{view:'student'},get:()=>''});
    let res=response();await handler('/upload')(req,res);assert.equal(res.statusCode,200);assert.equal(puts,1);assert.equal(stored.ownerid,sid);assert.equal(stored.kind,'consent');assert.equal(stored.requestkey,'K');assert.equal(res.data.id,fid);assert.ok(!JSON.stringify(res.data).includes('test-secret'));
    res=response();await handler('/files/:id')({get:()=>'',params:{id:fid},query:{view:'student'}},res);assert.equal(signed,1);assert.equal(res.data.url,'https://signed.example/file');
    stored={...stored,ownerid:bid};res=response();await handler('/files/:id')({get:()=>'',params:{id:fid},query:{view:'student'}},res);assert.equal(res.statusCode,403);assert.equal(signed,1);
  }finally{[jwt.verify,sessionService.actor,User.findOne,Application.findOne,Application.exists,Config.findOne,Upload.create,Upload.findOne,AWS.S3]=originals;}
});
test('reports use verified institution, summarize all matches and export without a pagination cap',async()=>{
  const originals=[jwt.verify,sessionService.actor,User.findOne,Application.find];const actor={_id:aid,colid:30,name:'Admin',email:'admin@test',role:'Sysadmin',status:1};
  jwt.verify=()=>({});sessionService.actor=async()=>actor;User.findOne=()=>chain(actor);
  const rows=Array.from({length:601},(_,i)=>({_id:String(i),student:'Student '+i,status:'Approved',days:2,programcode:'BP',reason:'Home visit',buildingname:'A'}));let limitCalls=0;
  Application.find=query=>{assert.equal(query.$and[0].colid,30);assert.deepEqual(query.$and[1].$and[0],{programcode:{$in:['BP']}});let result=rows;return {select(){return this;},sort(){return this;},skip(n){result=result.slice(n);return this;},limit(n){limitCalls++;result=result.slice(0,n);return this;},lean:async()=>result};};
  try{
    const req=all=>({get:()=>'',query:{view:'report'},body:{colid:999,filters:[{field:'programcode',operator:'in',values:['BP']}],all}});
    let res=response();await handler('/search')(req(false),res);assert.equal(res.data.total,601);assert.equal(res.data.rows.length,25);assert.equal(res.data.summary.statuses[0].value,601);assert.equal(limitCalls,1);
    res=response();await handler('/search')(req(true),res);assert.equal(res.data.rows.length,601);assert.equal(limitCalls,1);
  }finally{[jwt.verify,sessionService.actor,User.findOne,Application.find]=originals;}
});
test('public-purpose tokens and staff without the page grant cannot enter the workflow',async()=>{
  const Menu=require('../Models/menuaccessds'),Exclusion=require('../Models/userPageExclusion'),Additional=require('../services/additionalAccess');
  const originals=[jwt.verify,sessionService.actor,User.findOne,Menu.exists,Exclusion.exists,Additional.hasPage];
  try{
    jwt.verify=()=>({purpose:'public'});let res=response();await handler('/workflows')({get:()=>''},res);assert.equal(res.statusCode,401);
    const actor={_id:aid,colid:30,role:'Faculty',status:1,email:'faculty@test'};jwt.verify=()=>({});sessionService.actor=async()=>actor;User.findOne=()=>chain(actor);Exclusion.exists=async()=>false;Menu.exists=async query=>{assert.equal(query.colid,30);assert.equal(query.path,'/hostel-leave-workflow');return false;};Additional.hasPage=async()=>false;
    res=response();await handler('/workflows')({get:()=>'',body:{role:'All',colid:999}},res);assert.equal(res.statusCode,403);
  }finally{[jwt.verify,sessionService.actor,User.findOne,Menu.exists,Exclusion.exists,Additional.hasPage]=originals;}
});

const test = require('node:test'), assert = require('node:assert/strict');
const mongoose = require('mongoose'), jwt = require('jsonwebtoken');
const router = require('./hostelApplication'), sessionService = require('../services/linkedInstitutionSession');
const { Application, Workflow } = require('../Models/hostelapplicationflowds');
const Assignment = require('../Models/hostelbedassignmentmapds'), Room = require('../Models/hostelroommapds'), Legacy = require('../Models/hostelbedrequestds'), User = require('../Models/user'), Notification = require('../Models/userinboxnotification');
const handler = path => router.stack.find(layer => layer.route?.path === path).route.stack[0].handle;
const response = () => ({statusCode:200,set(){return this;},status(code){this.statusCode=code;return this;},sendStatus(code){this.statusCode=code;return this;},json(data){this.data=data;return this;}});
const chain = value => ({ select(){return this;},session(){return this;},lean:async()=>value });
test('approval advances without allocation, final approval allocates once, and full rooms remain pending', async () => {
  const originals = [jwt.verify,sessionService.actor,mongoose.startSession,Application.findOne,Assignment.init,Assignment.find,Assignment.exists,Assignment.create,Room.find,Legacy.find,User.findOne,Notification.create,Room.updateOne];
  const a='507f1f77bcf86cd799439011',b='507f1f77bcf86cd799439012',s='507f1f77bcf86cd799439013',r='507f1f77bcf86cd799439014',id='507f1f77bcf86cd799439015';
  let actor={_id:a,colid:30,email:'warden@test',name:'Warden',role:'Sysadmin'}, allocated=[], saves=0;
  const room={_id:r,colid:30,status:'Active',roomtype:'Single',noofbeds:1,buildingname:'A',block:'B',floor:'1',roomno:'101'};
  const document={_id:id,colid:30,studentid:s,email:'student@test',roomid:r,roomtype:'Single',status:'Pending',revision:0,step:0,levels:[{userid:a,email:'warden@test'},{userid:b,email:'final@test'}],history:[],toObject(){return {...this};},async save(){saves++;}};
  jwt.verify=()=>({});sessionService.actor=async()=>actor;
  mongoose.startSession=async()=>({withTransaction:async fn=>fn(),async endSession(){}});
  Application.findOne=query=>{assert.equal(query.colid,30);return {session:async()=>document};};
  Assignment.init=async()=>{};
  Assignment.find=query=>{assert.equal(query.colid,30);return chain(allocated);};
  Assignment.exists=query=>{assert.equal(query.colid,30);return {session:async()=>allocated.find(row=>String(row.studentid)===s)||null};};
  Assignment.create=async([values])=>{assert.equal(values.colid,30);assert.equal(values.bedno,1);const assignment={...values,_id:'assigned'};allocated.push(assignment);return [assignment];};
  Room.find=query=>{assert.equal(query.colid,30);return chain([room]);};Legacy.find=query=>{assert.equal(query.colid,30);assert.equal(query.status,'Pending');return chain([]);};
  Room.updateOne=async(query,update,options)=>{assert.equal(query.colid,30);assert.equal(query.noofbeds,1);assert.ok(options.session);return {matchedCount:1};};
  User.findOne=query=>chain(query.role?{_id:s,colid:30,role:'Student',name:'Student',email:'student@test',regno:'S1',status:1}:actor);
  Notification.create=async()=>{};
  try {
    const req=body=>({get:()=>'',body:{id,decision:'Approved',revision:document.revision,colid:999,...body}});
    let res=response();await handler('/review')(req({}),res);assert.equal(res.statusCode,200);assert.equal(document.status,'Pending');assert.equal(document.step,1);assert.equal(allocated.length,0);assert.equal(saves,1);
    actor={...actor,_id:b,email:'final@test'};
    res=response();await handler('/review')(req({}),res);assert.equal(res.statusCode,200);assert.equal(document.status,'Approved');assert.equal(document.bedno,1);assert.equal(allocated.length,1);assert.equal(saves,2);
    res=response();await handler('/review')(req({}),res);assert.equal(res.statusCode,400);assert.equal(allocated.length,1);assert.equal(saves,2);
    document.status='Pending';document.step=1;document.studentid='507f1f77bcf86cd799439019';Assignment.exists=()=>({session:async()=>null});
    res=response();await handler('/review')(req({}),res);assert.equal(res.statusCode,400);assert.match(res.data.message,/No available bed/);assert.equal(document.status,'Pending');assert.equal(allocated.length,1);assert.equal(saves,2);
    res=response();await handler('/review')(req({decision:'Rejected',comments:'Room capacity reached'}),res);assert.equal(document.status,'Rejected');assert.equal(allocated.length,1);
  } finally { [jwt.verify,sessionService.actor,mongoose.startSession,Application.findOne,Assignment.init,Assignment.find,Assignment.exists,Assignment.create,Room.find,Legacy.find,User.findOne,Notification.create,Room.updateOne]=originals; }
});
test('student room queries and history use verified student and institution, not request parameters', async () => {
  const originals=[jwt.verify,sessionService.actor,User.findOne,Application.find,Assignment.find];
  const student={_id:'507f1f77bcf86cd799439011',colid:30,email:'student@test',name:'Student',role:'Student',status:1};
  jwt.verify=()=>({});sessionService.actor=async()=>student;User.findOne=()=>chain(student);
  Application.find=query=>{assert.equal(query.colid,30);assert.equal(query.studentid,student._id);return {...chain([]),sort(){return this;}};};
  Assignment.find=query=>{assert.equal(query.colid,30);assert.ok(query.$or.some(q=>q.studentid===student._id));return chain([]);};
  try {const res=response();await handler('/mine')({get:()=>'',query:{colid:999,studentid:'other'}},res);assert.equal(res.statusCode,200);assert.equal(res.data.student._id,student._id);const forbidden=response();await handler('/workflows')({get:()=>''},forbidden);assert.equal(forbidden.statusCode,403);} finally {[jwt.verify,sessionService.actor,User.findOne,Application.find,Assignment.find]=originals;}
});
test('submission captures server room and approval route and is idempotent for the verified student', async () => {
  const originals=[jwt.verify,sessionService.actor,mongoose.startSession,User.findOne,User.find,Application.init,Application.findOne,Application.exists,Application.create,Workflow.init,Workflow.findOne,Workflow.updateOne,Assignment.exists,Assignment.find,Room.find,Legacy.exists,Legacy.find,Notification.create];
  const sid='507f1f77bcf86cd799439011',rid='507f1f77bcf86cd799439012',aid='507f1f77bcf86cd799439013';
  const student={_id:sid,colid:30,role:'Student',name:'Student',email:'student@test',status:1,regno:'S1'};
  let saved=null,creates=0;
  const emptyExists=query=>{assert.equal(query.colid,30);return {session:async()=>false};};
  jwt.verify=()=>({});sessionService.actor=async()=>student;mongoose.startSession=async()=>({withTransaction:async fn=>fn(),async endSession(){}});
  User.findOne=()=>chain(student);User.find=query=>{assert.equal(query.colid,30);return chain([{_id:aid,name:'Warden',email:'warden@test',role:'Faculty',status:1}]);};
  Application.init=async()=>{};Workflow.init=async()=>{};
  Application.findOne=query=>{assert.equal(query.colid,30);assert.equal(query.studentid,sid);return {session:async()=>saved};};
  Application.exists=emptyExists;Assignment.exists=emptyExists;Legacy.exists=emptyExists;
  Application.create=async([row])=>{creates++;saved={...row,_id:'application',status:'Pending'};return [saved];};
  Workflow.findOne=query=>{assert.equal(query.colid,30);return chain({_id:'workflow',name:'Current flow',revision:2,levels:[{userid:aid,title:'Warden'}]});};
  Workflow.updateOne=async(query)=>{assert.equal(query.colid,30);assert.equal(query.revision,2);return {matchedCount:1};};
  Room.find=query=>{assert.equal(query.colid,30);assert.equal(query._id,rid);return chain([{_id:rid,colid:30,roomtype:'Single',noofbeds:2,roomno:'101',buildingname:'A',block:'B',floor:'1'}]);};
  Assignment.find=()=>chain([]);Legacy.find=()=>chain([]);Notification.create=async()=>{};
  try {
    const req={get:()=>'',body:{roomid:rid,requestkey:'same-key',comments:'Please consider',colid:999,studentid:'someone-else',levels:[{userid:'forged'}],roomtype:'Forged'}};
    let res=response();await handler('/apply')(req,res);assert.equal(res.statusCode,200);assert.equal(saved.colid,30);assert.equal(saved.studentid,sid);assert.equal(saved.roomtype,'Single');assert.equal(saved.levels[0].userid,aid);assert.equal(saved.currentreviewer,'warden@test');assert.equal(saved.bedno,undefined);assert.equal(creates,1);
    res=response();await handler('/apply')(req,res);assert.equal(creates,1);assert.match(res.data.message,/already submitted/);
  } finally {[jwt.verify,sessionService.actor,mongoose.startSession,User.findOne,User.find,Application.init,Application.findOne,Application.exists,Application.create,Workflow.init,Workflow.findOne,Workflow.updateOne,Assignment.exists,Assignment.find,Room.find,Legacy.exists,Legacy.find,Notification.create]=originals;}
});

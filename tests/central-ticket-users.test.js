const test=require('node:test'),assert=require('node:assert/strict');
const User=require('../Models/user');
const {attachTicketUsers}=require('../services/centralTicketUsers');
test('batch enrichment matches raiser email AND ticket colid, preserves snapshots, excludes credentials',async t=>{
 let query,projection,calls=0;
 t.mock.method(User,'find',q=>{calls++;query=q;return {select(fields){projection=fields;return this;},lean:async()=>[{colid:42,name:'Current Name',email:'same@test',phone:'001234',role:'Faculty',department:'Science'},{colid:99,name:'Other College',email:'same@test',phone:'999',role:'All'}]};});
 const rows=[{colid:42,raisedby:'Snapshot',raisedbyemail:'same@test',raisedbyrole:'Staff'},{colid:99,raisedby:'Other',raisedbyemail:'SAME@TEST'}];
 const result=await attachTicketUsers(rows);assert.equal(calls,1);assert.equal(query.$or.length,2);assert.equal(query.$or[0].colid,42);assert.equal(query.$or[1].colid,99);assert.equal(result[0].ticketuser.name,'Current Name');assert.equal(result[0].ticketuser.phone,'001234');assert.equal(result[1].ticketuser.name,'Other College');assert.equal(result[0].raisedby,'Snapshot');assert.equal(result[0].ticketuser.password,undefined);assert.ok(!projection.includes('password'));assert.ok(!projection.includes('secret'));
});
test('missing and ambiguous users retain ticket raiser details without choosing another account',async t=>{
 t.mock.method(User,'find',()=>({select(){return this;},lean:async()=>[{colid:42,email:'duplicate@test',name:'A'},{colid:42,email:'duplicate@test',name:'B'}]}));
 const rows=[{colid:42,raisedby:'Original',raisedbyemail:'missing@test',raisedbyrole:'Faculty'},{colid:42,raisedby:'Snapshot Duplicate',raisedbyemail:'duplicate@test'}];
 const result=await attachTicketUsers(rows);assert.equal(result[0].ticketuser.found,false);assert.equal(result[0].ticketuser.name,'Original');assert.equal(result[1].ticketuser.found,false);assert.equal(result[1].ticketuser.name,'Snapshot Duplicate');
});
test('repeated raiser joins use a single batch query and no valid raisers skip User entirely',async t=>{
 const lookup=t.mock.method(User,'find',()=>({select(){return this;},lean:async()=>[]}));
 await attachTicketUsers([{colid:42,raisedbyemail:'a@test'},{colid:42,raisedbyemail:'a@test'}]);assert.equal(lookup.mock.calls[0].arguments[0].$or.length,1);
 await attachTicketUsers([{colid:42,raisedby:'No email'}]);assert.equal(lookup.mock.calls.length,1);
});
test('global ticket profile enrichment is optional and retains the existing support-password gate',async t=>{
 const controller=require('../controllers/centralticketctlrds'),Ticket=require('../Models/centralticketds'),Response=require('../Models/centralticketresponseds'),Ins=require('../Models/insdetails'),Institutions=require('../Models/institutions');
 const chain=value=>({sort(){return this;},limit(){return this;},select(){return this;},lean:async()=>value});
 t.mock.method(Ticket,'find',()=>chain([{_id:'t1',colid:42,raisedby:'Snapshot',raisedbyemail:'staff@test'}]));t.mock.method(Response,'find',()=>chain([]));t.mock.method(Ins,'find',()=>chain([]));t.mock.method(Institutions,'find',()=>chain([]));const users=t.mock.method(User,'find',()=>chain([{colid:42,email:'staff@test',name:'Current',role:'Faculty'}]));
 const call=async query=>{const res={code:200,status(n){this.code=n;return this;},json(v){this.data=v;}};await controller.getAllInstitutionTickets({query,body:{},headers:{}},res);return res;};
 assert.equal((await call({includeUserDetails:1})).code,403);assert.equal(users.mock.calls.length,0);
 assert.equal((await call({supportpassword:'kumropatash'})).data.data[0].ticketuser,undefined);assert.equal(users.mock.calls.length,0);
 assert.equal((await call({supportpassword:'kumropatash',includeUserDetails:1})).data.data[0].ticketuser.name,'Current');assert.equal(users.mock.calls.length,1);
});

const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),logic=require('../services/hrAppraisalLogic');
const source=[{_id:'a',component:'Basic',type:'Earning',amount:1000},{_id:'b',component:'PF',type:'Deduction',amount:100}];
function fixture({drift=false,mismatch=false,scheduledDrift=false}={}){
 const writes=[],session={name:'tx'},row={_id:'inc',colid:42,userid:'employee',email:'e@test',status:'Scheduled',effectivedate:'2000-01-01',components:logic.increase(source,10).map((c,i)=>({...c,newid:'new'+i})),save:async({session:s})=>{assert.equal(s,session);writes.push({record:true});}};
 const Salary={find(q){assert.deepEqual(JSON.parse(JSON.stringify({colid:q.colid,empid:q.empid})),{colid:42,empid:'e@test'});const scheduled=q.level==='Scheduled';if(!scheduled)assert.ok(q.level.test('Active'));return {session(s){assert.equal(s,session);return this;},lean:async()=>scheduled?source.map((s,i)=>({...s,_id:'new'+i,amount:scheduledDrift?1:logic.increase(source,10)[i].after})):drift?[{...source[0],amount:900},source[1]]:source};},updateMany:async(q,u,o)=>{assert.equal(o.session,session);assert.equal(q.colid,42);writes.push({q,u});return {matchedCount:mismatch?1:2};}};
 const module={exports:{}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../services/hrAppraisalIncrement'),'utf8'),{module,require:n=>({'mongoose':{},'../Models/hrappraisalds':{Increment:{},SalaryLock:{}},'../Models/hrsalstructure':Salary,'./hrAppraisalLogic':logic}[n]),Date,String,Number,Error,console});
 return {row,writes,activate:()=>module.exports.activate(row,session)};
}
test('due activation archives baseline and activates only its scheduled versions in transaction',async()=>{
 const f=fixture();await f.activate();assert.equal(f.row.status,'Applied');assert.equal(f.writes.length,3);
 assert.equal(f.writes[0].u.$set.level,'Archived');assert.equal(f.writes[0].u.$set.appraisalReplacedBy,'inc');
 assert.equal(f.writes[1].q.appraisalIncrementId,'inc');assert.equal(f.writes[1].q.level,'Scheduled');assert.equal(f.writes[1].u.$set.level,'Active');
 assert.equal(f.writes[1].u.$set.applieddate.toISOString(),'1999-12-31T18:30:00.000Z');
});
test('future or already applied increments do not mutate salary',async()=>{
 for(const change of [{effectivedate:'2099-01-01'},{status:'Applied'},{status:'Cancelled'}]){
  const f=fixture();Object.assign(f.row,change);await f.activate();assert.equal(f.writes.length,0);
 }
});
test('salary drift blocks activation and preserves active components',async()=>{
 const f=fixture({drift:true});await f.activate();assert.equal(f.row.status,'Blocked');assert.match(f.row.reason,/changed/);assert.equal(f.writes.length,1);assert.equal(f.writes[0].record,true);
});
test('tampered scheduled versions are blocked before current salary is archived',async()=>{
 const f=fixture({scheduledDrift:true});await f.activate();assert.equal(f.row.status,'Blocked');assert.match(f.row.reason,/Scheduled salary/);assert.equal(f.writes.length,1);assert.equal(f.writes[0].record,true);
});
test('partial salary version matches fail so the caller transaction must roll back',async()=>{
 const f=fixture({mismatch:true});await assert.rejects(f.activate(),/not applied/);assert.equal(f.row.status,'Scheduled');
});
test('legacy payroll query excludes scheduled and replaced appraisal versions while preserving unversioned rows',()=>{
 const code=fs.readFileSync(require.resolve('../controllers/hrsalarycontroller'),'utf8');
 assert.match(code,/appraisalReplacedBy:\s*\{\s*\$exists:\s*false\s*\}/);
 assert.match(code,/appraisalIncrementId:\s*\{\s*\$exists:\s*false\s*\}/);
 assert.match(code,/level:\s*\/\^Active\$\/i/);
 assert.match(code,/activateDue/);
});

const test=require('node:test'),assert=require('node:assert/strict'),mongoose=require('mongoose');
const service=require('../services/feeCategoryTransfer'),User=require('../Models/user'),Ledger=require('../Models/ledgerstud'),Fees=require('../Models/fees'),Audit=require('../Models/feecategorytransferds');
const sid='111111111111111111111111',fid='222222222222222222222222';
const student={_id:sid,colid:42,name:'Student',email:'s@example.com',role:'Student',regno:'S1',academicyear:'2026-27',program:'Science',programcode:'SCI',regulation:'R26',semester:'1',category:'General',quota:'Old',gender:'Female'};
const rows=[{_id:'old1',academicyear:'2024-25',semester:'1',amount:100,paid:50,balance:50},{_id:'old2',academicyear:'2026-27',semester:'2',amount:200,paid:100,balance:100},{_id:'oldcredit',academicyear:'2025-26',semester:'1',amount:20,paid:0,balance:-20,type:'Credit'}];
const fee={_id:fid,colid:42,academicyear:'2026-27',program:'Science',programcode:'SCI',regulation:'R26',semester:'1',category:'SC',quota:'New',gender:'All',feegroup:'Tuition',feecategory:'Tuition',feeeitem:'Course fee',amount:200,classdate:new Date('2026-12-01')};
const chain=value=>({session(){return this;},sort(){return this;},select(){return this;},lean:async()=>value,then:(resolve,reject)=>Promise.resolve(value).then(resolve,reject)});
function setup(t){
 t.mock.method(mongoose,'startSession',async()=>({withTransaction:fn=>fn(),endSession:async()=>{}}));
 const users=t.mock.method(User,'findOne',()=>chain(student));t.mock.method(User,'countDocuments',()=>chain(1));
 const profile=t.mock.method(User,'updateOne',async()=>({matchedCount:1}));
 const ledger=t.mock.method(Ledger,'find',()=>chain(rows)),clear=t.mock.method(Ledger,'updateMany',async()=>({matchedCount:3})),insert=t.mock.method(Ledger,'insertMany',async data=>data);
 t.mock.method(Fees,'find',()=>chain([fee]));const prior=t.mock.method(Audit,'findOne',()=>chain(null)),audit=t.mock.method(Audit,'create',async docs=>docs.map(row=>({toObject:()=>row})));
 const body={requestid:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',studentid:sid,category:'SC',quota:'New',changefees:true,mode:'automatic',feeids:[fid],feeFingerprints:{[fid]:service.feeHash(fee)},fingerprint:service.snapshot(student,rows)};
 return {users,profile,ledger,clear,insert,prior,audit,body};
}
test('transfer clears all old balances across academic years and creates one non-payment credit',async t=>{
 const mocks=setup(t),result=await service.apply({colid:42,actor:'admin@example.com',body:mocks.body});
 assert.equal(result.totalpaid,150);assert.equal(result.newfees,200);
 assert.deepEqual(mocks.ledger.mock.calls[0].arguments[0],{colid:42,regno:'S1'});
 const clear=mocks.clear.mock.calls[0].arguments;
 assert.equal(clear[0].colid,42);assert.equal(clear[0].regno,'S1');assert.deepEqual(clear[0]._id.$in,['old1','old2','oldcredit']);assert.equal(clear[1].$set.balance,0);assert.equal(clear[1].$set.paid,undefined);
 const created=mocks.insert.mock.calls[0].arguments[0],credit=created.find(row=>row.type==='Credit');
 assert.equal(created.length,2);assert.equal(credit.amount,150);assert.equal(credit.balance,-150);assert.equal(credit.paid,0);assert.equal(credit.colid,42);assert.equal(credit.regno,'S1');assert.equal(created[0].balance,200);
 assert.equal(mocks.profile.mock.calls[0].arguments[1].$set.category,'SC');assert.equal(result.oldrows.length,3);
});
test('same request is idempotent and cannot add fees or credit twice',async t=>{
 const mocks=setup(t),first=await service.apply({colid:42,actor:'admin@example.com',body:mocks.body});
 mocks.prior.mock.mockImplementation(()=>chain(first));
 const second=await service.apply({colid:42,actor:'admin@example.com',body:mocks.body});assert.equal(second.alreadyApplied,true);assert.equal(mocks.insert.mock.calls.length,1);
 await assert.rejects(service.apply({colid:42,actor:'admin@example.com',body:{...mocks.body,quota:'Different'}}),/different transfer/);
});
test('unchecked fee change updates profile only without altering ledger',async t=>{
 const mocks=setup(t);const result=await service.apply({colid:42,actor:'admin@example.com',body:{...mocks.body,changefees:false,feeids:[]}});
 assert.equal(result.changefees,false);assert.equal(mocks.profile.mock.calls.length,1);assert.equal(mocks.clear.mock.calls.length,0);assert.equal(mocks.insert.mock.calls.length,0);
});
test('stale ledger summary rejects transfer before writing',async t=>{
 const mocks=setup(t);await assert.rejects(service.apply({colid:42,actor:'admin@example.com',body:{...mocks.body,fingerprint:'stale'}}),/Reload/);assert.equal(mocks.profile.mock.calls.length,0);assert.equal(mocks.clear.mock.calls.length,0);
});
test('changed fee prices and nonmatching automatic rules reject transfer',async t=>{
 const mocks=setup(t);await assert.rejects(service.apply({colid:42,actor:'admin@example.com',body:{...mocks.body,feeFingerprints:{[fid]:'stale'}}}),/configuration changed/);
 await assert.rejects(service.apply({colid:42,actor:'admin@example.com',body:{...mocks.body,category:'OBC'}}),/no longer match/);assert.equal(mocks.profile.mock.calls.length,0);
});
test('manual fees must belong to selected template',async t=>{
 const mocks=setup(t);await assert.rejects(service.apply({colid:42,actor:'admin@example.com',body:{...mocks.body,mode:'manual',templateid:'wrong'}}),/chosen template/);
 const result=await service.apply({colid:42,actor:'admin@example.com',body:{...mocks.body,mode:'manual',templateid:service.templateId(fee)}});assert.equal(result.newfees,200);
});
test('fee matching includes year/program/regulation/category/quota/gender and summary groups semester',()=>{
 assert.equal(service.matches(fee,student,'SC','New'),true);assert.equal(service.matches({...fee,gender:'Male'},student,'SC','New'),false);assert.equal(service.matches({...fee,academicyear:'2025-26'},student,'SC','New'),false);assert.equal(service.matches({...fee,quota:'Other'},student,'SC','New'),false);
 const summary=service.summary(rows);assert.equal(summary.paid,150);assert.equal(summary.semesters.length,2);assert.equal(summary.balance,130);
});
test('duplicate student regno prevents financial transfer',async t=>{
 const mocks=setup(t);t.mock.method(User,'countDocuments',()=>chain(2));await assert.rejects(service.apply({colid:42,actor:'admin@example.com',body:mocks.body}),/Duplicate student regno/);assert.equal(mocks.profile.mock.calls.length,0);
});

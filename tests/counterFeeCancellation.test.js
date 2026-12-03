const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const id='111111111111111111111111',ledgerid='222222222222222222222222';
function fixture(options={}) {
  let state={receipt:{_id:id,colid:42,transactionid:'CF-1',paymode:'Cash',totalpaid:100,items:[{ledgerid,paidamount:100,regno:'R1',student:'Student',academicyear:'2026-27'}]},ledger:{_id:ledgerid,colid:42,regno:'R1',paid:350,balance:650,cash:350,status:'paid'},audit:[]};
  const routes={},chain=value=>({session(){return this;},select(){return this;},lean:async()=>value});
  const router={use(){},post(path,fn){routes[path]=fn;}};
  const Receipt={findOneAndUpdate(query,update,config){assert.equal(config.session,session);assert.equal(query.colid,42);if(options.foreign || state.receipt.cancelled)return chain(null);Object.assign(state.receipt,update.$set);return chain({...state.receipt});}};
  const Ledger={findOne(query){assert.equal(query.colid,42);return chain(options.missing?null:{...state.ledger});},async updateOne(query,update,config){assert.equal(config.session,session);for(const [field,amount]of Object.entries(update.$inc))state.ledger[field]+=amount;Object.assign(state.ledger,update.$set);}};
  const session={endSession:async()=>{},withTransaction:async fn=>{const before=JSON.parse(JSON.stringify(state));try {return await fn();}catch(error){state=before;throw error;}}};
  const deps={express:{Router:()=>router},jsonwebtoken:{},mongoose:{isValidObjectId:value=>/^[a-f\d]{24}$/i.test(value),startSession:async()=>session},'../Models/counterfee2transactionds':Receipt,'../Models/ledgerstud':Ledger,'../Models/counterfeecancellationds':{async create(rows){if(options.auditFailure)throw Error('Audit unavailable');state.audit.push(...rows);}},'../Models/user':{findOne(query){assert.deepEqual(Object.keys(query).sort(),['colid','regno','role']);assert.equal(query.colid,42);return chain({institution:'College'});}},'../services/counterFeeReversal':require('../services/counterFeeReversal')};
  vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/counterfeecancellationctlrds'),'utf8'),{module:{exports:{}},require:name=>deps[name],Date,Number,String,Object,Error});
  const cancel=async(body={})=>{const response={statusCode:200,status(code){this.statusCode=code;return this;},json(value){this.body=value;}};await routes['/cancel']({actor:{colid:42,email:'staff@test'},body:{id,cancelreason:'Duplicate',cancelnote:'Checked',...body}},response);return response;};
  return {cancel,state:()=>state};
}
test('reverses from current balances preserving later payments, records audit and blocks repeat cancellation',async()=>{
  const f=fixture();assert.equal((await f.cancel()).statusCode,200);assert.equal(f.state().ledger.paid,250);assert.equal(f.state().ledger.balance,750);assert.equal(f.state().ledger.cash,250);assert.equal(f.state().audit.length,1);assert.equal(f.state().audit[0].items[0].institution,'College');assert.equal(f.state().receipt.cancelreason,'Duplicate');
  assert.equal((await f.cancel()).statusCode,400);assert.equal(f.state().ledger.paid,250);assert.equal(f.state().audit.length,1);
});
test('missing/foreign receipt, missing ledger, audit failure and insufficient paid balance cannot partially cancel',async()=>{
  for(const options of [{foreign:true},{missing:true},{auditFailure:true}]){const f=fixture(options);assert.equal((await f.cancel()).statusCode,400);assert.equal(f.state().ledger.paid,350);assert.equal(f.state().receipt.cancelled,undefined);assert.equal(f.state().audit.length,0);}
  const f=fixture();f.state().ledger.paid=50;assert.equal((await f.cancel()).statusCode,400);assert.equal(f.state().ledger.balance,650);assert.equal(f.state().receipt.cancelled,undefined);
});
test('requires a cancellation reason',async()=>{const f=fixture();assert.equal((await f.cancel({cancelreason:' '})).statusCode,400);assert.equal(f.state().ledger.paid,350);});

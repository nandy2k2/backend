const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {supervisorPaymentState}=require('../utils/supervisorPaymentFilter');
function fixture() {
  const routes={},queries=[],pipelines=[];
  const rows=Array.from({length:650},(_,i)=>({_id:`r${i}`,regno:`R${i}`,colid:42,exam:'Final',program:i%2?'Old name':'New name',programcode:'P1',coursecode:'C1',paymentstatus:['Paid','Unpaid','Partially Paid','Waived','Unlinked'][i%5],attendance:'No',fees:'No',admitcardeligible:'No'}));
  const router={get(path,fn){routes[path]=fn;}};
  const Roll={aggregate:async pipeline=>{pipelines.push(pipeline);return pipelines.length===1?[{_id:{academicyear:'2026-27',examcode:'E1'},examname:'Final'}]:[{_id:{programcode:'P1',coursecode:'C1'},program:'New name',course:'Course'}];},find(query){queries.push(query);return {sort(){return this;},lean:async()=>rows};}};
  const Institution={findOne(query){assert.equal(query.colid,42);return {sort(){return this;},lean:async()=>({institutionname:'Institution'})};}};
  const module={exports:{}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/supervisorsheet2bctlrds'),'utf8'),{module,require:name=>name==='express'?{Router:()=>router}:name==='../Models/conductexamrollds'?Roll:name==='../Models/insdetails'?Institution:require('../utils/supervisorPaymentFilter')});
  const query={colid:42,academicyear:'2026-27',examcode:'E1',programcode:'P1',coursecode:'C1',program:'New name',course:'Course'};
  async function call(path,extra={}){const res={statusCode:200,status(code){this.statusCode=code;return this;},json(data){this.data=data;}};await routes[path]({query:{...query,...extra}},res);return res;}
  return {call,queries,pipelines};
}
test('All loads every matching roll without a row cap, name match or eligibility condition',async()=>{
  const f=fixture(),res=await f.call('/sheet',{fees:'Yes',attendance:'Yes',admitcardeligible:'Yes'});
  assert.equal(res.statusCode,200);assert.equal(res.data.rows.length,650);assert.equal(res.data.totalMatching,650);
  assert.deepEqual(Object.keys(f.queries[0]).sort(),['academicyear','colid','coursecode','examcode','programcode']);
  assert.ok(res.data.rows.some(row=>row.program==='Old name'));assert.ok(res.data.rows.every(row=>row.admitcardeligible==='No'));
});
test('Paid includes cleared waivers; Unpaid includes partial and unlinked without silently dropping students',async()=>{
  const f=fixture(),paid=await f.call('/sheet',{payment:'Paid'}),unpaid=await f.call('/sheet',{payment:'Unpaid'});
  assert.equal(paid.data.rows.length,260);assert.equal(unpaid.data.rows.length,390);
  assert.ok(paid.data.rows.every(row=>['Paid','Waived'].includes(row.paymentstatus)));
  assert.equal(supervisorPaymentState({paymentstatus:' paid '}),'Paid');assert.equal(supervisorPaymentState({fees:'Yes'}),'Unpaid');
});
test('filter options are scoped examroll codes and do not require masters or matching labels',async()=>{
  const f=fixture(),res=await f.call('/options');assert.equal(res.statusCode,200);
  assert.equal(res.data.courses[0].programcode,'P1');assert.equal(f.pipelines[0][0].$match.colid,42);assert.equal(f.pipelines[1][0].$match.examcode,'E1');
  assert.deepEqual(Object.keys(f.pipelines[1][2].$group._id),['programcode','coursecode']);
});
test('invalid institution, missing selection and invalid payment filter are rejected before querying',async()=>{
  const f=fixture();for(const extra of [{colid:0},{programcode:''},{payment:'anything'}])assert.equal((await f.call('/sheet',extra)).statusCode,400);assert.equal(f.queries.length,0);
});

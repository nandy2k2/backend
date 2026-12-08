const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const query={colid:42,academicyear:'2026-27',examcode:'E1',program:'Pharmacy',programcode:'P1',course:'Chemistry',coursecode:'C1'};
function fixture(){
 const routes={},queries=[],pipelines=[];
 const rows=Array.from({length:650},(_,i)=>({_id:`r${i}`,regno:`R${i}`,batch:'B1',fees:'No',attendance:'No',admitcardeligible:'No',exam:'Practical exam'}));
 const roll={aggregate:async pipeline=>{pipelines.push(pipeline);return [];},distinct:async(field,filter)=>{queries.push({field,filter});return ['B10','B1','',null,'B2'];},find:filter=>{queries.push({filter});return {sort(){return this;},lean:async()=>rows};}};
 const module={exports:{}};vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/supervisorsheetpracticalctlrds'),'utf8'),{module,require:name=>name==='express'?{Router:()=>({get:(path,fn)=>routes[path]=fn})}:name.includes('conductexamroll')?roll:{findOne:filter=>{queries.push({filter});return {sort(){return this;},lean:async()=>({institutionname:'College'})};}}});
 return {queries,pipelines,async call(path,query){const res={statusCode:200,status(value){this.statusCode=value;return this;},json(data){this.data=data;}};await routes[path]({query},res);return res;}};
}
test('batch choices cascade from scoped examroll year/exam/program/course only, without eligibility conditions',async()=>{
 const f=fixture(),res=await f.call('/batches',query);assert.equal(res.statusCode,200);assert.deepEqual(JSON.parse(JSON.stringify(res.data.batches)),['B1','B2','B10']);assert.equal(f.queries[0].field,'batch');assert.deepEqual(JSON.parse(JSON.stringify(f.queries[0].filter)),query);
});
test('sheet requires exact batch and includes every matching row regardless of eligibility',async()=>{
 const f=fixture(),res=await f.call('/sheet',{...query,batch:'B1',fees:'Yes'});assert.equal(res.statusCode,200);assert.equal(res.data.rows.length,650);assert.equal(res.data.batch,'B1');assert.equal(res.data.rows[0].fees,'No');assert.deepEqual(JSON.parse(JSON.stringify(f.queries[0].filter)),{...query,batch:'B1'});assert.equal(f.queries[1].filter.colid,42);
});
test('missing institution, course or batch is rejected before querying students',async()=>{
 const f=fixture();assert.equal((await f.call('/sheet',query)).statusCode,400);assert.equal((await f.call('/batches',{colid:42})).statusCode,400);assert.equal((await f.call('/options',{})).statusCode,400);assert.equal(f.queries.length,0);
});

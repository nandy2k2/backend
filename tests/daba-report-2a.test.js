const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function setup(){
 const routes={},queries=[];
 const rows=[{_id:'a',regno:'R1',student:'First',fees:'No'},{_id:'b',regno:'R1',student:'Second',attendance:'No'},{_id:'c',regno:'R1',student:'Ambiguous'},{_id:'d',regno:'',student:'No registration'}];
 const chain=data=>({sort(){return this;},select(){return this;},lean:async()=>data});
 const roll={find:q=>{queries.push(q);return chain(rows);},aggregate:async pipeline=>{queries.push(pipeline);return [{_id:{academicyear:'2026',examcode:'E1',exam:'Final',program:'P',programcode:'PC',course:'C',coursecode:'CC'}}];}};
 const users={find:q=>{queries.push(q);return chain([{regno:'R1',name:'First',photo:'first.jpg'},{regno:'R1',name:'Second',photo:'second.jpg'}]);}};
 const router={get:(path,handler)=>routes[path]=handler};const module={exports:{}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/dabareport2a'),'utf8'),{module,Map,Set,require:p=>p==='express'?{Router:()=>router}:p.endsWith('/conductexamrollds')?roll:p.endsWith('/user')?users:{findOne:()=>chain({institutionname:'College'})}});
 const call=async(path,query,user)=>{let status=200,data;await routes[path]({query,user},{status(n){status=n;return this;},json(v){data=v;}});return {status,data};};return {call,queries};
}
const query={colid:42,academicyear:'2026',examcode:'E1',program:'P',programcode:'PC',course:'C',coursecode:'CC'};
test('retains every roll including duplicate and blank regnos, without eligibility or master gating',async()=>{
 const app=setup(),r=await app.call('/sheet',query);assert.equal(r.status,200);assert.equal(r.data.rows.length,4);assert.deepEqual(Array.from(r.data.rows,r=>r._id),['a','b','c','d']);assert.equal(r.data.rows[0].photo,'first.jpg');assert.equal(r.data.rows[1].photo,'second.jpg');assert.equal(r.data.rows[2].photo,'');assert.equal(r.data.rows[1].student,'Second');assert.equal(app.queries[0].fees,undefined);assert.equal(app.queries[0].colid,42);assert.equal(app.queries[1].colid,42);
});
test('options come from colid scoped examroll and cross-colid requests are blocked',async()=>{
 const app=setup(),r=await app.call('/options',query);assert.equal(r.data.exams[0].examname,'Final');assert.equal(app.queries[0][0].$match.colid,42);assert.equal(app.queries[1][0].$match.examcode,'E1');assert.equal((await app.call('/sheet',query,{colid:99})).status,400);
});

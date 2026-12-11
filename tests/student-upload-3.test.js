const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function setup(){
 const routes={},queries=[],writes=[];
 const chain=rows=>({select(){return this;},sort(){return this;},skip(){return this;},limit(){return this;},lean:async()=>rows});
 const User={countDocuments:async q=>{queries.push(q);return 3;},exists:async()=>false,create:async v=>{writes.push(v);return v;},findOneAndUpdate:async(q,v)=>{queries.push(q);writes.push(v);return {...v.$set,_id:q._id};},deleteMany:async q=>{queries.push(q);return {deletedCount:1};},find:q=>{queries.push(q);return chain([]);}};
 const Program={exists:async q=>{queries.push(q);return q.colid===42&&q.year==='2026-27'&&q.programcode==='BSC';},find:()=>chain([{programcode:'BSC'}])};
 const Semester={exists:async q=>{queries.push(q);return q.semester==='1';}};
 const Fees={exists:async q=>{queries.push(q);return q.feecategory==='General';},find:q=>{queries.push(q);return chain([{feecategory:'General',semester:'1',amount:100},{feecategory:'General',semester:'1',amount:50},{feecategory:'General',semester:'2',amount:200}]);}};
 const router={get:(p,f)=>routes['GET '+p]=f,post:(p,f)=>routes['POST '+p]=f};
 const module={exports:{}};vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/studentupload3'),'utf8'),{module,Map,Promise,Date,require:p=>p==='express'?{Router:()=>router}:p.endsWith('/user')?User:p.endsWith('/mprograms')?Program:p.endsWith('/semestermasterds')?Semester:p.endsWith('/fees')?Fees:require(p)});
 const call=async(path,body,method='POST',user)=>{let status=200,data;await routes[method+' '+path]({body:method==='POST'?body:{},query:method==='GET'?body:{},user},{status(n){status=n;return this;},json(v){data=v;}});return {status,data};};return {call,writes,queries};
}
const row={colid:42,academicyear:'2026-27',admissionyear:'2026-27',name:'New Student',gender:'Female',phone:'9000000000',city:'City',address:'Address',fathermobile:'123',mothermobile:'456',program:'Science',programcode:'BSC',semester:'1',feecategory:'General',status:0};
test('creates User Student, saves all requested fields, zero status, scoped serial and generated credentials',async()=>{const app=setup(),r=await app.call('/save',row);assert.equal(r.status,200);assert.equal(app.writes[0].regno,'42-2026-27-BSC-4');assert.equal(app.writes[0].status,0);assert.equal(app.writes[0].mothermobile,'456');assert.equal(app.writes[0].role,'Student');assert.ok(app.writes[0].password);assert.match(app.writes[0].email,/@students.local$/);});
test('update is institution scoped and never overwrites login or unrelated fields',async()=>{const app=setup();await app.call('/save',{...row,id:'507f1f77bcf86cd799439011',email:'bad',password:'bad',role:'All',photo:'bad'});assert.equal(app.queries.at(-1).colid,42);assert.equal(app.queries.at(-1).role,'Student');assert.equal(app.writes[0].$set.password,undefined);assert.equal(app.writes[0].$set.photo,undefined);});
test('bulk skips invalid rows, reports errors and fills missing programcode from master',async()=>{const app=setup(),r=await app.call('/bulk',{colid:42,rows:[{...row,programcode:''},{...row,name:''},{...row,feecategory:'Missing'}]});assert.equal(r.data.saved,1);assert.equal(r.data.errors.length,2);assert.equal(r.data.errors[0].row,2);assert.equal(app.writes.length,1);});
test('fee summary uses institution academic year program code and fee category, totals semesterwise',async()=>{const app=setup(),r=await app.call('/fees',row,'GET');assert.equal(r.data.summary[0].amount,150);assert.equal(r.data.summary[1].amount,200);assert.equal(app.queries[0].colid,42);assert.equal(app.queries[0].academicyear,row.academicyear);assert.equal(app.queries[0].programcode,'BSC');assert.equal(app.queries[0].feecategory,'General');});
test('deletes without a password while retaining institution, Student role and ID validation',async()=>{
 const app=setup(), ids=['507f1f77bcf86cd799439011'];
 assert.equal((await app.call('/save',row,'POST',{colid:99})).status,400);
 for(const body of [{colid:42,ids:[]},{colid:42,ids:['bad']},{colid:0,ids}]) assert.equal((await app.call('/delete',body)).status,400);
 assert.equal((await app.call('/delete',{colid:42,ids},'POST',{colid:99})).status,400);
 assert.equal(app.queries.length,0);
 for(const password of [undefined,'wrong']) {
  const result=await app.call('/delete',{colid:42,ids,password},'POST',{colid:42});
  assert.equal(result.status,200);assert.equal(result.data.deleted,1);
  assert.equal(app.queries.at(-1).colid,42);assert.equal(app.queries.at(-1).role,'Student');
  assert.deepEqual(Array.from(app.queries.at(-1)._id.$in),ids);
 }
});

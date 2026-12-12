const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const input={colid:42,academicyear:'2026-27',examcode:'E1',program:'Science',programcode:'BSC',course:'Maths',coursecode:'M1'};
function fixture(settings={}){
 const routes={},queries=[];let guard;
 const data=(settings.rows||[{_id:'1',regno:'R1',student:'Eligible',admitcardeligible:'Yes',fees:'No',attendance:'No'},{_id:'2',regno:'R1',student:'Not eligible',admitcardeligible:'No'},{_id:'3',regno:'R2',student:'Missing flag'},{_id:'4',regno:'',student:'No regno',admitcardeligible:'Yes'}]).map(row=>({...input,...row}));
 const chain=value=>({select(){return this;},lean:async()=>value});
 const deps={express:{Router:()=>({use:fn=>{guard=fn;},get:(p,fn)=>{routes[p]=fn;}})},jsonwebtoken:{verify:()=>{if(settings.invalid)throw Error();return {colid:42,user:'staff@test'};}},'../Models/conductexamds':{find:q=>{queries.push(['exams',q]);return chain([{examname:'Final',examcode:'E1',academicyear:'2026-27'}]);},findOne:q=>{queries.push(['exam',q]);return chain(settings.missingMasters?null:{examname:'Final',examcode:'E1'});}},'../Models/conductexamcourseds':{find:q=>{queries.push(['courses',q]);return chain([{...input}]);},findOne:q=>{queries.push(['course',q]);return chain(settings.missingMasters?null:{...input});}},'../Models/conductexamrollds':{find:q=>{queries.push(['roll',q]);return chain(data.filter(row=>Object.entries(q).every(([field,value])=>row[field]===value)));}},'../Models/insdetails':{findOne:q=>{queries.push(['institution',q]);return chain({institutionname:'College'});}},'../Models/user':{find:q=>{queries.push(['user',q]);return chain([{regno:'R1',name:'Other name',photo:'a.jpg'},{regno:'R1',name:'Another name',photo:'b.jpg'},{regno:'R2',name:'Missing flag',photo:'r2.jpg'}]);}},'../services/linkedInstitutionSession':{actor:async()=>({_id:'u1',colid:42,role:settings.role||'All'})},'../Models/userPageExclusion':{exists:async()=>!!settings.excluded},'../Models/menuaccessds':{exists:async()=>!!settings.allowed},'../services/additionalAccess':{hasPage:async()=>!!settings.additional}};
 const menuExists=deps['../Models/menuaccessds'].exists;
 deps['../Models/menuaccessds'].exists=async query=>{queries.push(['permission',query]);return menuExists(query);};
 const module={exports:{}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/dabareport2b'),'utf8'),{require:path=>{assert.ok(deps[path],path);return deps[path];},module,process:{env:{JWT_SECRET:'test'}}});
 if(settings.page)module.exports.forPage(settings.page);
 return {queries,async call(path,query=input){let next=false;const req={query,get:()=> 'Bearer test'},res={statusCode:200,status(n){this.statusCode=n;return this;},json(value){this.data=value;return this;}};await guard(req,res,()=>{next=true;});if(next)await routes[path](req,res);return res;}};
}
test('All includes every matching roll, including duplicate/empty regnos and ineligible or missing flags',async()=>{
 const f=fixture(),r=await f.call('/sheet',{...input,consider:'All'});
 assert.equal(r.statusCode,200);assert.equal(r.data.rows.length,4);assert.deepEqual(Array.from(r.data.rows,row=>row._id),['1','2','3','4']);
 const query=f.queries.find(([kind])=>kind==='roll')[1];assert.equal(query.admitcardeligible,undefined);assert.equal(query.fees,undefined);assert.equal(query.attendance,undefined);assert.equal(query.colid,42);assert.equal(query.coursecode,'M1');
 assert.equal(r.data.rows[0].student,'Eligible');assert.equal(r.data.rows[1].student,'Not eligible');assert.equal(r.data.rows[0].photo,'');assert.equal(r.data.rows[2].photo,'r2.jpg');
});
test('Admit Eligible filters only admitcardeligible Yes, never fees/attendance flags',async()=>{
 const f=fixture(),r=await f.call('/sheet',{...input,consider:'Admit Eligible'});
 assert.equal(r.data.rows.length,2);assert.deepEqual(Array.from(r.data.rows,row=>row._id),['1','4']);
 assert.equal(f.queries.find(([kind])=>kind==='roll')[1].admitcardeligible,'Yes');
 assert.equal(r.data.rows[0].fees,'No');
});
test('2c1 copy retains All/Admit Eligible matching and enforces its own page access',async()=>{
 const settings={page:'/conduct-exam-daba-report-new-2c1',role:'Faculty',allowed:true};
 const f=fixture(settings);assert.equal((await f.call('/sheet',{...input,consider:'All'})).data.rows.length,4);assert.equal((await f.call('/sheet',{...input,consider:'Admit Eligible'})).data.rows.length,2);assert.ok(f.queries.some(([kind,q])=>kind==='permission'&&q.path===settings.page));
 const denied=await fixture({...settings,allowed:false}).call('/sheet');assert.equal(denied.statusCode,403);assert.equal(denied.data.message,'DABA New 2c1 access required');
 assert.throws(()=>fixture({page:'/unrelated'}),/Invalid DABA page/);
});
test('program and course names never constrain matching, including renamed, blank or omitted names',async()=>{
 const rows=[{_id:'a',regno:'R1',program:'Old program name',course:'Old course name',admitcardeligible:'Yes'},{_id:'b',regno:'R1',program:'',course:'',admitcardeligible:'No'},{_id:'other-colid',colid:99},{_id:'other-year',academicyear:'2025-26'},{_id:'other-exam',examcode:'OTHER'},{_id:'other-program',programcode:'OTHER'},{_id:'other-course',coursecode:'OTHER'}];
 for(const names of [{program:'Renamed program',course:'Renamed course'},{program:'',course:''},{program:undefined,course:undefined}]){
  const f=fixture({rows}),r=await f.call('/sheet',{...input,...names,consider:'All'});
  assert.equal(r.statusCode,200);assert.deepEqual(Array.from(r.data.rows,row=>row._id),['a','b']);
  const q=f.queries.find(([kind])=>kind==='roll')[1];assert.deepEqual(Object.keys(q).sort(),['colid','academicyear','examcode','programcode','coursecode'].sort());
  const master=f.queries.find(([kind])=>kind==='course')[1];assert.equal(master.program,undefined);assert.equal(master.course,undefined);
  const eligible=await f.call('/sheet',{...input,...names,consider:'Admit Eligible'});assert.deepEqual(Array.from(eligible.data.rows,row=>row._id),['a']);
 }
});
test('missing masters do not suppress matching Examroll records and headings fall back to the rows',async()=>{
 const f=fixture({missingMasters:true}),r=await f.call('/sheet',{...input,consider:'All'});
 assert.equal(r.statusCode,200);assert.equal(r.data.rows.length,4);assert.equal(r.data.course.programcode,'BSC');assert.equal(r.data.course.coursecode,'M1');assert.equal(r.data.course.course,'Maths');assert.equal(r.data.exam.examcode,'E1');
});
test('missing selection defaults to All; invalid eligibility mode and incomplete selection are rejected',async()=>{
 const f=fixture();assert.equal((await f.call('/sheet')).data.rows.length,4);
 for(const consider of ['Unknown',{$ne:''}])assert.equal((await f.call('/sheet',{...input,consider})).statusCode,400);
 assert.equal((await f.call('/sheet',{...input,coursecode:''})).statusCode,400);
});
test('filter options retain the original master sources, scoped by academic year and examcode',async()=>{
 const f=fixture(),r=await f.call('/options');assert.equal(r.data.exams[0].examcode,'E1');
 assert.equal(f.queries[0][0],'exams');assert.equal(f.queries[0][1].colid,42);assert.equal(f.queries[1][0],'courses');assert.equal(f.queries[1][1].examcode,'E1');
});
test('verified colid and page permissions apply without modifying original DABA endpoints',async()=>{
 assert.equal((await fixture({invalid:true}).call('/options')).statusCode,401);
 assert.equal((await fixture().call('/options',{...input,colid:99})).statusCode,403);
 assert.equal((await fixture({role:'Faculty'}).call('/options')).statusCode,403);
 assert.equal((await fixture({role:'Faculty',allowed:true}).call('/options')).statusCode,200);
 assert.equal((await fixture({role:'Faculty',additional:true}).call('/options')).statusCode,200);
 assert.equal((await fixture({excluded:true}).call('/options')).statusCode,403);
});

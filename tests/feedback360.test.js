const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const logic=require('../services/feedback360');
const questionnaire=logic.sections([{title:'Teaching',questions:[{question:'Clarity?'},{question:'Preparation?'}]}]);
test('sections normalize stable question ids; scores are integer ratings 1 to 5 only',()=>{
 assert.equal(questionnaire[0].questions[1].id,'0:1');
 assert.deepEqual(logic.answers(questionnaire,{'0:0':1,'0:1':5}).map(q=>q.score),[1,5]);
 for(const input of [{},{'0:0':0,'0:1':5},{'0:0':2.5,'0:1':5},{'0:0':'5','0:1':5},{'0:0':6,'0:1':5},{'0:0':5,'0:1':5,extra:4}])assert.throws(()=>logic.answers(questionnaire,input));
 assert.throws(()=>logic.sections([{title:'',questions:[]} ]));
});
test('overall gives domains equal weight, reports counts and keeps unrated users without zero scores',()=>{
 const rows=logic.summarize([{_id:'u',name:'Faculty'},{_id:'empty'}],[{targetid:'u',domain:'Self',average:5},...Array.from({length:4},()=>({targetid:'u',domain:'Students',average:1}))]);
 assert.equal(rows[0].overall,3);assert.equal(rows[0].domains.Students.count,4);assert.equal(rows[0].coverage,2);assert.equal(rows[0].responses,5);assert.equal(rows[1].overall,null);assert.equal(rows[1].domains.Peer.average,null);
});
test('compulsory courses match the student context; electives require an exact allocation including cross-program electives',()=>{
 const actor={programcode:'P1',regulation:'R1'},base={programcode:'P1',regulation:'R1',semester:'1',coursecode:'C1'};
 const courses=[{...base,deliverytype:'Compulsory'},{...base,coursecode:'E1',deliverytype:'Elective'},{...base,programcode:'P2',coursecode:'E2',deliverytype:'Elective'},{...base,programcode:'P3',deliverytype:'Compulsory'}];
 assert.deepEqual(logic.studentCourses(courses,[],actor),[courses[0]]);
 assert.deepEqual(logic.studentCourses(courses,[courses[2]],actor),[courses[0],courses[2]]);
 assert.deepEqual(logic.studentCourses(courses,[{...courses[1],semester:'2'}],actor),[courses[0]]);
});
const copy=x=>JSON.parse(JSON.stringify(x));
function fixture({domain='Peer',role='Faculty',allow=true,excluded=false,purpose=false,active='Yes',duplicate=false,revisionConflict=false}={}){
 const routes={},queries=[],writes=[];
 const actor={_id:'actor',name:'Alice',email:'alice@test',colid:42,role,programcode:'P1',regulation:'R1',regno:'S1'};
 const target={_id:'target',name:'Bob',email:'bob@test',role:'Faculty'};
 const form={_id:'form',colid:42,academicyear:'2026',feedback:'Annual',role:'Faculty',active,responses:0,revision:1,questionnaires:Object.fromEntries(logic.domains.map(d=>[d,questionnaire]))};
 const chain=rows=>({select(){return this;},sort(){return this;},session(){return this;},lean:async()=>copy(rows)});
 const session={withTransaction:async fn=>{const n=writes.length;try{await fn();}catch(e){writes.length=n;throw e;}},endSession:async()=>{}};
 const Course={academicyear:'2026',programcode:'P1',regulation:'R1',semester:'1',coursecode:'C1',deliverytype:'Elective'};
 const deps={express:{Router:()=>({get:(p,fn)=>routes['GET '+p]=fn,post:(p,fn)=>routes['POST '+p]=fn})},mongoose:{isValidObjectId:v=>typeof v==='string'&&!!v,models:{usermanagementrole:{exists:async()=>true}},startSession:async()=>session},jsonwebtoken:{verify:()=>({user:actor.email,colid:42,purpose:purpose?'other':undefined})},'../Models/feedback360ds':{Form:{findOne:q=>{queries.push(['form',q]);return chain(q.active&&active!=='Yes'?null:form);},find:()=>chain([form]),updateOne:async(q,u,o)=>{queries.push(['update',q]);assert.equal(o.session,session);writes.push({form:u});return {matchedCount:revisionConflict?0:1};}},Response:{find:q=>{queries.push(['response',q]);return chain([]);},create:async(rows,o)=>{assert.equal(o.session,session);if(duplicate)throw Object.assign(Error(),{code:11000});writes.push({response:rows[0]});}}},'../Models/user':{findOne:()=>chain(actor),find:q=>{queries.push(['user',q]);return chain(q._id==='actor'?[actor]:[target]);}},'../Models/menuaccessds':{exists:async()=>allow},'../Models/userPageExclusion':{exists:async()=>excluded},'../services/additionalAccess':{hasPage:async()=>false},'../Models/organizationhierarchyds':{find:q=>{queries.push(['hierarchy',q]);return chain([{employeeemail:'bob@test',manageremail:'bob@test'}]);}},'../Models/regulationcoursemapds':{find:q=>{queries.push(['courses',q]);return chain([Course]);}},'../Models/nepclassenrollmentds':{find:q=>{queries.push(['enrollment',q]);return chain([{...Course,regno:'S1',status:'Approved'}]);}},'../Models/workloadassignmentds':{find:q=>{queries.push(['workload',q]);return chain([{...Course,_id:'allocation',facultyemail:'bob@test',facultyname:'Bob'}]);}},'../services/feedback360':logic};
 vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/feedback360'),'utf8'),{module:{exports:{}},require:n=>{if(!deps[n])throw Error('Unexpected dependency '+n);return deps[n];},process:{env:{JWT_SECRET:'test'}},Object,String,Number,RegExp,Set,Map,Array,Error});
 return {queries,writes,async call(method,path,body={},query={}){const req={body,query,get:()=> 'Bearer test'},res={code:200,status(n){this.code=n;return this;},sendStatus(n){this.code=n;return this;},set(){return this;},json(data){this.data=data;return this;}};await routes[method+' '+path](req,res);return res;},domain};
}
const submission={id:'form',targetid:'target',answers:{'0:0':3,'0:1':5},colid:999,respondentid:'spoof'};
test('submission stores authenticated respondent and tenant, snapshot and mean score',async()=>{
 const f=fixture(),res=await f.call('POST','/fill/Peer',submission);assert.equal(res.code,201);const row=f.writes.find(w=>w.response).response;assert.equal(row.colid,42);assert.equal(row.respondentid,'actor');assert.equal(row.average,4);assert.equal(row.answers[0].question,'Clarity?');assert.equal(row.targetemail,'bob@test');assert.equal(f.queries.find(q=>q[0]==='user')[1].colid,42);
 assert.equal(f.writes.find(w=>w.form).form.$addToSet.lockedDomains,'Peer');
});
test('duplicate submission and concurrent form revision roll back the response counter',async()=>{
 for(const options of [{duplicate:true},{revisionConflict:true}]){const f=fixture(options),r=await f.call('POST','/fill/Peer',submission);assert.ok([400,409].includes(r.code));assert.equal(f.writes.length,0);}
});
test('forged targets, inactive feedback, invalid ratings and unauthorized roles are blocked',async()=>{
 for(const [options,body] of [[{}, {...submission,targetid:'other'}],[{active:'No'},submission],[{}, {...submission,answers:{'0:0':99,'0:1':5}}],[{allow:false},submission],[{excluded:true},submission],[{purpose:true},submission],[{role:'Student'},submission]]){const f=fixture(options),r=await f.call('POST','/fill/Peer',body);assert.notEqual(r.code,201);assert.equal(f.writes.length,0);}
});
test('manager and reportee directions resolve from active colid-scoped hierarchy',async()=>{
 for(const domain of ['Manager','Reportee']){const f=fixture(),r=await f.call('POST','/fill/'+domain,submission);assert.equal(r.code,201);const q=f.queries.find(q=>q[0]==='hierarchy')[1];assert.equal(q.colid,42);assert.equal(q.status,'Active');assert.ok(q[domain==='Reportee'?'employeeemail':'manageremail'].test('alice@test'));}
});
test('student course submission requires approved elective allocation and stores course context',async()=>{
 const f=fixture({role:'Student'}),r=await f.call('POST','/fill/Students',{...submission,assignmentid:'allocation'});assert.equal(r.code,201);const e=f.queries.find(q=>q[0]==='enrollment')[1];assert.equal(e.colid,42);assert.equal(e.regno,'S1');assert.ok(e.status.test('Approved'));const row=f.writes.find(w=>w.response).response;assert.equal(row.coursecode,'C1');assert.equal(row.semester,'1');
 const g=fixture({role:'Student'});assert.equal((await g.call('POST','/fill/Students',{...submission,assignmentid:'forged'})).code,400);
});
test('database uniqueness applies across domains and courses for one respondent and target',()=>{
 const {Response}=require('../Models/feedback360ds');
 assert.ok(Response.schema.indexes().some(([keys,options])=>options.unique&&JSON.stringify(keys)===JSON.stringify({colid:1,feedbackid:1,respondentid:1,targetid:1})));
});

const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function fixture({allow=true,excluded=false,invalid=false,role='Faculty'}={}){
 let auth;const routes={},queries=[],saved=[];const chain=data=>({select(){return this;},sort(){return this;},lean:async()=>data});
 const deps={express:{Router:()=>({use:fn=>auth=fn,get:(path,fn)=>routes[path]=fn,post:(path,fn)=>routes[path]=fn})},jsonwebtoken:{verify:()=>{if(invalid)throw Error();return {user:'staff@test',colid:42};}},mongoose:{isValidObjectId:value=>typeof value==='string'&&/^[a-f\d]{24}$/i.test(value)},'../Models/user':{findOne:query=>{queries.push(query);return chain({colid:42,email:'staff@test',role});}},'../Models/examinationcenterds':{find:query=>{queries.push(query);return chain([]);},create:async row=>{saved.push(row);return row;},findOneAndUpdate:async(query,update)=>{queries.push(query);saved.push(update.$set);return update.$set;},deleteMany:async query=>{queries.push(query);return {deletedCount:query._id.$in.length};}},'../Models/academicmasterinstitutionds':{distinct:async(field,query)=>{queries.push(query);return ['College'];}},'../Models/userPageExclusion':{exists:async()=>excluded},'../Models/menuaccessds':{exists:async query=>{queries.push(query);return allow;}},'../services/additionalAccess':{hasPage:async()=>false}};
 const module={exports:{}};vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/examinationCenter'),'utf8'),{module,require:name=>deps[name],process:{env:{JWT_SECRET:'test'}},String,Number,Object,Error});
 return {queries,saved,async call(path,body={},query={}){const req={path,body,query,get:()=> 'Bearer test'},res={code:200,status(code){this.code=code;return this;},json(data){this.data=data;}};let next=false;await auth(req,res,()=>next=true);if(next)await routes[path](req,res);return res;}};
}
test('center master creates and edits scoped records using verified actor, validates institution and defaults Active to Yes',async()=>{
 const f=fixture(),row={centername:'Main Center',centercode:'C1',description:'Hall',institution:'College',colid:99,user:'spoof'};assert.equal((await f.call('/save',row)).code,200);assert.equal(f.saved[0].colid,42);assert.equal(f.saved[0].user,'staff@test');assert.equal(f.saved[0].active,'Yes');assert.equal((await f.call('/save',{...row,id:'a'.repeat(24),active:'No'})).code,200);assert.ok(f.queries.every(query=>query.colid===42));assert.equal((await f.call('/save',{...row,institution:'Other college'})).code,400);assert.equal((await f.call('/save',{...row,active:'Maybe'})).code,400);
});
test('admit-card choices return active centers only and require access to 2b, while CRUD requires master access',async()=>{
 const f=fixture();await f.call('/choices');assert.ok(f.queries.some(query=>query.active==='Yes'));assert.ok(f.queries.some(query=>query.path==='/conduct-exam-hall-ticket-2b'));await f.call('/list');assert.ok(f.queries.some(query=>query.path==='/conduct-exam-examination-center-master'));assert.equal((await fixture({allow:false}).call('/choices')).code,403);assert.equal((await fixture({invalid:true}).call('/list')).code,401);assert.equal((await fixture({excluded:true}).call('/save',{})).code,403);
});
test('bulk deletion is scoped and invalid IDs cannot delete arbitrary records',async()=>{
 const f=fixture();assert.equal((await f.call('/delete',{ids:['a'.repeat(24),'b'.repeat(24)],colid:99})).data.deleted,2);assert.ok(f.queries.every(query=>query.colid===42));assert.equal((await f.call('/delete',{ids:[{$ne:null}]})).code,400);
});
test('bulk upload skips invalid rows while accepting the same field contract as the template',async()=>{
 const f=fixture(),res=await f.call('/bulk',{rows:[{centername:'One',centercode:'C1',description:'',institution:'College',active:'Yes'},{centername:'Two',centercode:'C2',institution:'Wrong'}]});assert.equal(res.data.saved,1);assert.equal(res.data.errors[0].row,3);assert.equal(f.saved[0].colid,42);
});
test('DABA new 2 can use active center choices with its own page permission, not an unrelated page',async()=>{
 const f=fixture();assert.equal((await f.call('/choices',{}, {page:'/conduct-exam-daba-report-new-2',colid:99})).code,200);assert.ok(f.queries.some(query=>query.path==='/conduct-exam-daba-report-new-2'));assert.ok(f.queries.every(query=>query.colid===42));assert.equal((await f.call('/choices',{}, {page:'/unrelated'})).code,400);
});
test('DABA new 2b resolves examination centers using its own assigned page permission',async()=>{
 const f=fixture();assert.equal((await f.call('/choices',{}, {page:'/conduct-exam-daba-report-new-2b'})).code,200);assert.ok(f.queries.some(query=>query.path==='/conduct-exam-daba-report-new-2b'));assert.ok(f.queries.every(query=>query.colid===42));
});
test('DABA new 2c uses its own center permission; Sysadmin keeps default access',async()=>{
 const f=fixture();assert.equal((await f.call('/choices',{}, {page:'/conduct-exam-daba-report-new-2c'})).code,200);assert.ok(f.queries.some(q=>q.path==='/conduct-exam-daba-report-new-2c'));
 assert.equal((await fixture({allow:false}).call('/choices',{}, {page:'/conduct-exam-daba-report-new-2c'})).code,403);
 assert.equal((await fixture({role:'Sysadmin',allow:false,excluded:true}).call('/choices',{}, {page:'/conduct-exam-daba-report-new-2c'})).code,200);
});
test('DABA new 2c1 has independent center-choice permission',async()=>{
 const f=fixture();assert.equal((await f.call('/choices',{}, {page:'/conduct-exam-daba-report-new-2c1'})).code,200);assert.ok(f.queries.some(q=>q.path==='/conduct-exam-daba-report-new-2c1'));
});

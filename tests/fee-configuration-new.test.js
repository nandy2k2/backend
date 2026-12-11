const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),mongoose=require('mongoose');
const {targetSemesters,expand,key,identity}=require('../services/feeConfigurationNew');
const P='111111111111111111111111',Q='222222222222222222222222',C='333333333333333333333333',I='444444444444444444444444';
const selection={academicyear:'2026-27',institution:'College A',programids:[P],quotaids:[Q],categoryids:[C],itemids:[I]};
const base={colid:42,academicyear:'2026-27',institution:'College A',programid:P,program:'Science',programcode:'BSC',quotaid:Q,quota:'General',categoryid:C,feecategory:'Tuition',itemid:I,feeitem:'Teaching',availableSemesters:['1','2','3','4'],amount:1000,mode:'All Semesters',semesters:[]};
const edit=(mode='All Semesters',semesters=[])=>({id:[P,Q,C,I].join('|'),amount:1200,mode,semesters});
function match(row,q={}){return Object.entries(q).every(([k,v])=>k==='$or'?v.some(part=>match(row,part)):v&&typeof v==='object'&&v.$in?v.$in.some(x=>String(x)===String(row[k])||x===null&&row[k]==null):v&&typeof v==='object'&&'$exists'in v?(row[k]!==undefined)===v.$exists:v&&typeof v==='object'&&v.$ne?row[k]!==v.$ne:String(row[k])===String(v));}
function fixture(settings={}){
 const routes={},calls=[];let guard;
 const data={programs:[{_id:P,colid:42,year:'2026-27',institution:'College A',program:'Science',programcode:'BSC'}],masters:[{_id:Q,colid:42,kind:'quotas',name:'General',active:'Yes'},{_id:C,colid:42,kind:'categories',name:'Tuition',active:'Yes'},{_id:I,colid:42,kind:'items',name:'Teaching',active:'Yes'}],semesters:['1','2','3','4'].map(semester=>({colid:42,academicyear:'2026-27',programid:P,semester})),fees:settings.fees||[]};
 const chain=rows=>({select(){return this;},sort(){return this;},lean:async()=>rows});
 const model=name=>({collection:{createIndex:async(keys,options)=>{calls.push(['index',name,keys,options]);return 'feeconfignewkey_1';}},find:q=>{calls.push(['find',name,q]);return chain(data[name].filter(r=>match(r,q)));},bulkWrite:async ops=>{calls.push(['bulk',name,ops]);for(const {updateOne:op} of ops){let old=data[name].find(r=>match(r,op.filter));if(!old&&op.upsert){old={_id:new mongoose.Types.ObjectId().toString(),...op.filter,...op.update.$setOnInsert};data[name].push(old);}if(old)Object.assign(old,op.update.$set);}return {matchedCount:ops.length};}});
 const deps={mongoose,express:{Router:()=>({use:fn=>{guard=fn;},get:(p,fn)=>{routes[`GET ${p}`]=fn;},post:(p,fn)=>{routes[`POST ${p}`]=fn;}})},jsonwebtoken:{verify:()=>{if(settings.invalidToken)throw Error();return {user:'verified@test',colid:42};}},'../Models/feeconfigurationnewds':{Master:model('masters'),Semester:model('semesters')},'../Models/mprograms':model('programs'),'../Models/fees':model('fees'),'../Models/semestermasterds':{find:()=>chain([{semester:'1'}])},'../Models/academicmasterinstitutionds':{exists:async q=>q.colid===42&&q.institution==='College A',find:()=>chain([{institution:'College A'}])},'../services/feeConfigurationNew':require('../services/feeConfigurationNew'),'../services/linkedInstitutionSession':{actor:async()=>({_id:'actor',colid:42,email:'verified@test',name:'Admin',role:settings.role||'All'})},'../Models/userPageExclusion':{findOne:()=>chain(null)},'../Models/menuaccessds':{exists:async()=>false},'../services/additionalAccess':{hasPage:async()=>false}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/feeconfigurationnewctlrds'),'utf8'),{require:n=>{assert.ok(deps[n],n);return deps[n];},module:{exports:{}},process:{env:{JWT_SECRET:'test'}},Date});
 return {data,calls,async call(route,body={},params={}){const req={body,params,query:{},get:()=> 'Bearer test'},res={statusCode:200,status(n){this.statusCode=n;return this;},json(value){this.data=value;return this;}};let next=false;await guard(req,res,()=>{next=true;});if(next)await routes[route](req,res);return res;}};
}
test('semester scopes use only configured program semesters with natural first/last selection',()=>{
 assert.deepEqual(targetSemesters(['10','2','1'],'All Semesters'),['1','2','10']);
 assert.deepEqual(targetSemesters(['10','2','1'],'Enrollment time'),['1']);
 assert.deepEqual(targetSemesters(['10','2','1'],'Last semester'),['10']);
 assert.deepEqual(targetSemesters(['1','2','3'],'Specific Semester',['3','1']),['1','3']);
 assert.throws(()=>targetSemesters([],'All Semesters'));assert.throws(()=>targetSemesters(['1'],'Specific Semester',['2']));
});
test('expansion validates money, preserves quota/institution and gives stable distinct unique keys',()=>{
 const rows=expand([base],{email:'admin@test'});assert.equal(rows.length,4);assert.equal(rows[0].institution,'College A');assert.equal(rows[0].feeeitem,'Teaching');assert.equal(new Set(rows.map(r=>r.feeconfignewkey)).size,4);
 assert.equal(rows[0].feeconfignewkey,key(identity(base,'1')));
 assert.throws(()=>expand([{...base,amount:''}],{}));assert.throws(()=>expand([{...base,amount:1.001}],{}));assert.throws(()=>expand([base,base],{}));
});
test('preview loads existing amount and exact master-based course context, without loading other institutions',async()=>{
 const f=fixture({fees:[{...identity(base,'1'),amount:750,gender:'All'}]});
 const r=await f.call('POST /preview',{...selection,colid:999,user:'spoof'});
 assert.equal(r.statusCode,200);assert.equal(r.data.rows[0].amount,750);assert.equal(r.data.rows[0].mode,'All Semesters');assert.equal(r.data.rows[0].availableSemesters.length,4);
 assert.ok(f.calls.filter(c=>c[0]==='find').every(c=>c[2].colid===42));
 assert.equal((await f.call('POST /preview',{...selection,institution:'Other'})).statusCode,400);
});
test('repeated saves upsert each semester once, retain the institution and update amounts',async()=>{
 const f=fixture();const payload={...selection,rows:[edit()]};
 assert.equal((await f.call('POST /save',payload)).data.saved,4);assert.equal(f.data.fees.length,4);
 const index=f.calls.find(call=>call[0]==='index');assert.equal(index[3].unique,true);assert.equal(index[3].sparse,true);assert.ok(f.calls.indexOf(index)<f.calls.findIndex(call=>call[0]==='bulk'));
 assert.equal((await f.call('POST /save',{...payload,rows:[{...edit(),amount:1600}]})).data.saved,4);assert.equal(f.data.fees.length,4);
 assert.ok(f.data.fees.every(r=>r.amount===1600&&r.institution==='College A'&&r.user==='verified@test'));
 assert.ok(f.calls.filter(c=>c[0]==='bulk').every(c=>c[2].every(op=>op.updateOne.filter.colid===42)));
});
test('enrollment, final and specific semesters save only their applicable rows',async()=>{
 for(const [mode,selected,expected] of [['Enrollment time',[],['1']],['Last semester',[],['4']],['Specific Semester',['2','4'],['2','4']]]){
  const f=fixture(),res=await f.call('POST /save',{...selection,rows:[edit(mode,selected)]});assert.equal(res.statusCode,200);assert.deepEqual(f.data.fees.map(r=>r.semester),expected);
 }
});
test('compatible legacy rows are updated, not duplicated; ambiguous old duplicates block the complete save',async()=>{
 const old={_id:'555555555555555555555555',...identity(base,'1'),amount:500,gender:'All',classdate:'old',regulation:'R1'};
 const f=fixture({fees:[old]});assert.equal((await f.call('POST /save',{...selection,rows:[edit()]})).statusCode,200);
 assert.equal(f.data.fees.length,4);assert.equal(old.amount,1200);assert.equal(old.classdate,'old');assert.equal(old.regulation,'R1');
 const duplicate=fixture({fees:[old,{...old,_id:'666666666666666666666666'}]});assert.equal((await duplicate.call('POST /save',{...selection,rows:[edit()]})).statusCode,400);assert.ok(!duplicate.calls.some(c=>c[0]==='bulk'));
});
test('missing program semesters, invalid master IDs and invalid amounts never write',async()=>{
 const f=fixture();f.data.semesters=[];assert.equal((await f.call('POST /preview',selection)).statusCode,400);
 const g=fixture();assert.equal((await g.call('POST /save',{...selection,rows:[{...edit(),amount:-1}]})).statusCode,400);
 assert.equal((await g.call('POST /preview',{...selection,quotaids:[P]})).statusCode,400);assert.ok(!g.calls.some(c=>c[0]==='bulk'));
});
test('new APIs require verified login and role/page permission',async()=>{
 assert.equal((await fixture({invalidToken:true}).call('GET /options')).statusCode,401);
 assert.equal((await fixture({role:'Faculty'}).call('POST /preview',selection)).statusCode,403);
});
test('all four new master models define tenant-scoped uniqueness without affecting legacy fee rows',()=>{
 const {Master,Semester}=require('../Models/feeconfigurationnewds');const Fees=require('../Models/fees');
 assert.ok(Master.schema.indexes().some(([fields,options])=>fields.colid&&fields.kind&&fields.key&&options.unique));
 assert.ok(Semester.schema.indexes().some(([fields,options])=>fields.colid&&fields.academicyear&&fields.programid&&fields.semester&&options.unique));
 assert.ok(Fees.schema.indexes().some(([fields,options])=>fields.feeconfignewkey&&options.unique&&options.sparse));
 assert.ok(Fees.schema.path('institution'));
});

const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const id='111111111111111111111111',scope={academicyear:'2026-27',examcode:'E1',programcode:'P1',coursecode:'C1'};
function fixture({conflict=false,assignmentFailure=false}={}){
 let state={row:{_id:id,colid:42,...scope,answerbooklink:''},assignment:{status:'Pending',answerbooklink:''}},queries=[];
 const copy=value=>JSON.parse(JSON.stringify(value)),session={endSession:async()=>{},withTransaction:async fn=>{const before=copy(state);try{return await fn();}catch(error){state=before;throw error;}}};
 const deps={mongoose:{startSession:async()=>session},'../Models/conductexamrollds':{findOneAndUpdate(query,update,config){queries.push(query);assert.equal(config.session,session);return {lean:async()=>{if(conflict)return null;Object.assign(state.row,update.$set);state.row.history=update.$push?.answerbookhistory;return state.row;}};}},'../Models/conductexamscanningassignmentds':{async updateMany(query,update,config){assert.equal(query.colid,42);assert.equal(query.examrollid,id);assert.equal(config.session,session);if(assignmentFailure)throw Error('Assignment unavailable');Object.assign(state.assignment,update.$set);}}};
 const module={exports:{}};vm.runInNewContext(fs.readFileSync(require.resolve('../services/scanAnswerbook'),'utf8'),{module,require:name=>deps[name],URL,Date,Number,String,Object,Error});
 return {service:module.exports,state:()=>state,queries};
}
test('lookup requires scope and preserves leading-zero shortcodes; accepts any attendance status',()=>{
 const {service}=fixture();const query=service.answerbookLookup(42,{...scope,shortbarcode:' 00123 ',colid:99,attended:'Yes'});assert.equal(query.colid,42);assert.equal(query.shortbarcode,'00123');assert.equal(query.attended,undefined);
 assert.equal(service.answerbookLookup(42,{...scope,mongodbid:id})._id,id);assert.equal(service.answerbookLookup(42,{...scope,regno:'R1'}).regno,'R1');
 assert.throws(()=>service.answerbookLookup(42,scope));assert.throws(()=>service.answerbookLookup(42,{...scope,mongodbid:'wrong'}));assert.throws(()=>service.answerbookLookup(42,{regno:'R1'}));
});
test('only safe HTTP/HTTPS links are accepted',()=>{const {service}=fixture();for(const url of ['javascript:alert(1)','data:text/plain,hello','https://user:password@example.com/x','not a link'])assert.throws(()=>service.answerbookUrl(url));assert.equal(service.answerbookUrl(' https://example.com/book.pdf '),'https://example.com/book.pdf');});
test('save updates only the scoped examroll and synchronizes existing assignments with audit',async()=>{
 const f=fixture(),row=await f.service.saveAnswerbook({colid:42,email:'staff@test'},{...scope,id,colid:99,expectedLink:'',answerbooklink:'https://example.com/book.pdf'});
 assert.equal(row.answerbooklink,'https://example.com/book.pdf');assert.equal(f.state().assignment.status,'Completed');assert.equal(f.state().row.history.updatedby,'staff@test');assert.equal(f.queries[0].colid,42);assert.equal(f.queries[0].coursecode,'C1');
});
test('conflicts and assignment errors cannot leave a partial save; expected link is mandatory',async()=>{
 const actor={colid:42,email:'staff@test'},body={...scope,id,expectedLink:'',answerbooklink:'https://example.com/book.pdf'};
 for(const options of [{conflict:true},{assignmentFailure:true}]){const f=fixture(options);await assert.rejects(f.service.saveAnswerbook(actor,body));assert.equal(f.state().row.answerbooklink,'');assert.equal(f.state().assignment.status,'Pending');}
 const f=fixture(),withoutExpected={...body};delete withoutExpected.expectedLink;await assert.rejects(f.service.saveAnswerbook(actor,withoutExpected),/Reload the entry/);
});

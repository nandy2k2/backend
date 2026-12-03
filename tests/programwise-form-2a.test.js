const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const Submission=require('../Models/conductexamformsubmissionds');
test('copy has a sparse unique submission key without constraining original submissions',()=>{
  const index=Submission.schema.indexes().find(([fields])=>fields.singleSubmissionKey);
  assert.equal(index[1].unique,true);assert.equal(index[1].sparse,true);
  assert.equal(new Submission().singleSubmissionKey,undefined);
});
test('copy rejects an already-submitted unpaid form before any ledger or examroll write',async()=>{
  const queries=[],saved={_id:'saved',totalfee:1000,status:'Submitted'};
  const chain=value=>({lean:async()=>value});
  const models={User:{findOne:()=>chain({name:'Student',regno:'R1'})},Form:{findOne:()=>chain({academicyear:'2026-27'})},Submission:{findOne:query=>{queries.push(query);return chain(saved);}}};
  const module={exports:{}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/conductexamformctlrds'),'utf8'),{module,exports:module.exports,require:name=>{
    if(name==='path')return require('node:path');
    if(name==='multer')return Object.assign(()=>({single(){return ()=>{};}}),{memoryStorage:()=>({})});
    if(name==='../Models/user')return models.User;
    if(name==='../Models/conductexamformds')return models.Form;
    if(name==='../Models/conductexamformsubmissionds')return models.Submission;
    return {};
  },Date,Number,String,Array,Object,Set,Map,RegExp,console,process});
  const res={statusCode:200,status(code){this.statusCode=code;return this;},json(body){this.body=body;}};
  await module.exports.submitStudentExamForm({singleSubmissionLock:true,body:{colid:42,regno:'R1',academicyear:'2026-27',formid:'F1',examcode:'E1',courses:[{coursecode:'C1'}]}},res);
  assert.equal(res.statusCode,409);assert.equal(res.body.singleSubmission._id,'saved');assert.equal(queries[0].colid,42);assert.equal(queries[0].regno,'R1');assert.equal(queries[0].examcode,'E1');
});

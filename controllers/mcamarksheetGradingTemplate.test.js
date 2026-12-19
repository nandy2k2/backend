const test=require('node:test'),assert=require('node:assert/strict');
const ctl=require('./mcamarksheetctlrds'),Detail=require('../Models/exammodel2gradingtemplatedetailds');
const res=()=>({code:200,status(c){this.code=c;return this;},json(d){this.data=d;return this;}});
test('grading template rows are scoped to colid and template, highest band first',async()=>{
  const orig=Detail.find;let filter;
  Detail.find=f=>{filter=f;return {select(){return this;},lean:async()=>[{frommarks:45,tomarks:49,grade:'C'},{frommarks:95,tomarks:100,grade:'O+++'},{frommarks:0,tomarks:44,grade:'F'}]};};
  try{
    let r=res();await ctl.gradingTemplate({query:{colid:'30',templateid:'T1'}},r);
    assert.deepEqual(filter,{colid:30,templateid:'T1'});assert.deepEqual(r.data.rows.map(x=>x.grade),['O+++','C','F']);
    r=res();await ctl.gradingTemplate({query:{colid:'30'}},r);assert.equal(r.code,400);
    r=res();await ctl.gradingTemplate({query:{templateid:'T1'}},r);assert.equal(r.code,400);
  }finally{Detail.find=orig;}
});

const Marksheet=require('../Models/mcamarksheetds'),User=require('../Models/user'),Mooc=require('../Models/moocvalueaddedstudentds'),Ins=require('../Models/insdetails'),Cls=require('../Models/exammodel2classconfigurationds');
test('student semesters lists marksheet semesters with how many of the given students have rows',async()=>{
  const orig=Marksheet.aggregate;let pipeline;
  Marksheet.aggregate=async p=>{pipeline=p;return [
    {_id:{semester:'2',academicyear:'2024-25',examcode:'EX1',exam:'Summer 2025',regno:'S1'}},
    {_id:{semester:'2',academicyear:'2024-25',examcode:'EX1',exam:'Summer 2025',regno:'S2'}},
    {_id:{semester:'10',academicyear:'2025-26',examcode:'EX9',exam:'',regno:'S1'}},
    {_id:{semester:'1',academicyear:'2023-24',examcode:'EX0',exam:'Winter',regno:'S1'}}];};
  try{
    const r=res();await ctl.studentSemesters({body:{colid:'30',regnos:['S1','S2','S1',' ']}},r);
    assert.deepEqual(pipeline[0].$match,{colid:30,regno:{$in:['S1','S2']}});
    assert.deepEqual(r.data.semesters.map(x=>[x.semester,x.students]),[['1',1],['2',2],['10',1]]);
    assert.deepEqual(r.data.semesters[1].exams,[{examcode:'EX1',exam:'Summer 2025'}]);
    assert.deepEqual(r.data.semesters[2].exams,[{examcode:'EX9',exam:'EX9'}]);
    const bad=res();await ctl.studentSemesters({body:{regnos:['S1']}},bad);assert.equal(bad.code,400);
  }finally{Marksheet.aggregate=orig;}
});
test('exact=1 matches whole enrollment no and semester; without it the old contains-match stays',async()=>{
  const saved=[Marksheet.find,User.findOne,Mooc.find,Ins.findOne,Cls.findOne];let query;
  const chain=v=>({sort(){return this;},select(){return this;},lean:async()=>v});
  Marksheet.find=q=>{query=q;return chain([]);};User.findOne=()=>chain(null);Mooc.find=()=>chain([]);Ins.findOne=()=>chain({});Cls.findOne=()=>chain(null);
  try{
    await ctl.marksheet({query:{colid:'30',regno:'2301',semester:'1',exact:'1'}},res());
    assert.equal(query.regno.test('2301'),true);assert.equal(query.regno.test('230101'),false);
    assert.equal(query.semester.test(' 1 '),true);assert.equal(query.semester.test('10'),false);
    await ctl.marksheet({query:{colid:'30',regno:'2301',semester:'1'}},res());
    assert.equal(query.semester.test('10'),true);
  }finally{[Marksheet.find,User.findOne,Mooc.find,Ins.findOne,Cls.findOne]=saved;}
});

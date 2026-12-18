const {test}=require('node:test'),assert=require('node:assert/strict'),router=require('./resultProcessing3');
const Model=require('../Models/resultprocessing3ds'),Course=require('../Models/regulationcoursemapds'),Exam=require('../Models/conductexamds');
const chain=value=>({lean:async()=>value,sort(){return this;}}),response=()=>({status(code){this.code=code;return this;},json(data){this.data=data;},sendStatus(code){this.code=code;}}),handler=path=>router.stack.find(layer=>layer.route?.path===path).route.stack[0].handle;
const body={academicyear:'2026-27',regulation:'R',examcode:'EX1',programcode:'P',semester:'1',coursecode:'C',component:'E'};
test('view loads across exams using only remaining scope filters even if caller supplies an examcode',async()=>{
 const old={course:Course.findOne,exam:Exam.findOne,find:Model.find};try{Course.findOne=()=>chain({program:'Program',programcode:'P',semester:'1',course:'Course',coursecode:'C'});Exam.findOne=()=>{throw Error('View must not require exam lookup');};Model.find=query=>{assert.equal(query.examcode,undefined);assert.equal(query.colid,30);assert.equal(query.component,'E');return chain([{examcode:'EX1'},{examcode:'EX2'}]);};const res=response();await handler('/:view/load')({params:{view:'view'},actor:{colid:30},body},res);assert.equal(res.data.rows.length,2);}finally{Course.findOne=old.course;Exam.findOne=old.exam;Model.find=old.find;}
});
test('split save updates only selected OTE/Internal group and invalidates computed results',async()=>{
 const old={course:Course.findOne,exam:Exam.findOne,init:Model.init,find:Model.findOne,update:Model.updateOne};try{
  Course.findOne=()=>chain({program:'Program',programcode:'P',semester:'1',course:'Course',coursecode:'C'});Exam.findOne=()=>chain({examcode:'EX1',examname:'Exam'});Model.init=async()=>{};Model.findOne=()=>chain({_id:'id',revision:2,student:'Student',internal1:7,ote1:4});let set;
  Model.updateOne=async(query,update)=>{assert.equal(query.revision,2);set=update.$set;return {matchedCount:1};};
  const req={params:{view:'entry-split'},actor:{colid:30,email:'staff@test'},body:{...body,markgroup:'OTE',rows:[{regno:'R1',revision:2,ote1:5,ote2:1,ote3:2,ote4:3,internal1:999}]}},res=response();
  await handler('/:view/save')(req,res);assert.equal(res.data.saved,1);assert.equal(set.ote1,5);assert.equal(set.internal1,undefined);assert.equal(set.total,null);assert.equal(set.stage,'Draft');
  req.body.markgroup='Internal';req.body.rows=[{regno:'R1',revision:2,internal1:6,internal2:2,internal3:3,internal4:1,ote1:999}];await handler('/:view/save')(req,res);assert.equal(set.internal1,6);assert.equal(set.ote1,undefined);
 }finally{Course.findOne=old.course;Exam.findOne=old.exam;Model.init=old.init;Model.findOne=old.find;Model.updateOne=old.update;}
});

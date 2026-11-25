const test=require('node:test'),assert=require('node:assert/strict'),mongoose=require('mongoose'),jwt=require('jsonwebtoken');
const router=require('../controllers/syllabusAyurveda'),User=require('../Models/user'),Course=require('../Models/regulationcoursemapds'),Semester=require('../Models/semestermasterds'),Syllabus=require('../Models/syllabusds');
const id='111111111111111111111111';
const chain=value=>({select(){return this;},sort(){return this;},lean:async()=>value});
const body={academicyear:'2026-27',regulation:'R26',programcode:'SCI',semester:'1',coursecode:'PHY',courseid:id,coursetype:'Non Lecture',unit:'1',module:'Introduction',referencebook:'Reference',coveragepercentage:20,term:2,lhweightage:4,nlhweightage:6,contents:[{chaptercontentslno:'1',chaptercontent:'First topic'},{chaptercontentslno:'2',chaptercontent:'Second topic'}]};
function setup(t){
 t.mock.method(jwt,'verify',()=>({colid:42,user:'admin@example.com'}));t.mock.method(User,'findOne',()=>chain({colid:42,role:'All',email:'admin@example.com'}));
 t.mock.method(Course,'findOne',()=>chain({_id:id,program:'Science',course:'Physics',type:'Major',subject:'Physics'}));t.mock.method(Semester,'exists',async()=>true);
 t.mock.method(mongoose,'startSession',async()=>({withTransaction:fn=>fn(),endSession:async()=>{}}));t.mock.method(Syllabus,'deleteMany',async()=>({}));
 return t.mock.method(Syllabus,'insertMany',async rows=>rows);
}
async function save(input){let status=200,data;await router.stack.find(layer=>layer.route?.path==='/save').route.stack[0].handle({body:input,get:()=> 'Bearer test'},{status(code){status=code;return this;},sendStatus(code){status=code;},json(value){data=value;}});return {status,data};}
test('chapter rows save new fields in shared syllabus and retain legacy syllabus content',async t=>{
 const insert=setup(t);const result=await save({...body,colid:99,program:'Spoof'});assert.equal(result.status,200);
 const rows=insert.mock.calls[0].arguments[0];assert.equal(rows.length,2);assert.equal(rows[0].colid,42);assert.equal(rows[0].program,'Science');assert.equal(rows[0].syllabus,'First topic');assert.equal(rows[0].chaptercontent,'First topic');assert.equal(rows[1].chaptercontentslno,'2');assert.equal(rows[0].term,2);assert.equal(rows[0].referencebook,'Reference');assert.equal(rows[0].lhweightage,4);assert.equal(rows[0].nlhweightage,6);assert.equal(rows[0].ayurvedagroupid,rows[1].ayurvedagroupid);
});
test('duplicate serial numbers and invalid coverage cannot save',async t=>{
 const insert=setup(t);assert.equal((await save({...body,coveragepercentage:101})).status,400);
 assert.equal((await save({...body,contents:[body.contents[0],body.contents[0]]})).status,400);assert.equal(insert.mock.calls.length,0);
});
test('Year/Sem must exist in institution semester master',async t=>{
 const insert=setup(t);const semester=t.mock.method(Semester,'exists',async()=>false);assert.equal((await save(body)).status,400);assert.equal(semester.mock.calls[0].arguments[0].colid,42);assert.equal(insert.mock.calls.length,0);
});

const {test}=require('node:test'),assert=require('node:assert/strict'),logic=require('./resultProcessing3');
const row=(ote,internal)=>Object.fromEntries([...logic.regular.map((k,i)=>[k,i===0?ote:i===4?internal:0]),...logic.remedial.map(k=>[k,0])]);
test('initial processing sums groups, scales by half and rounds upwards before checking threshold',()=>{
 const a=logic.initial(row(10,9));assert.equal(a.otetotal,10);assert.equal(a.internaltotal,9);assert.equal(a.consolidatedscaled,9.5);assert.equal(a.consolidatedscaled1,10);assert.equal(a.remedialrequired,'No');assert.equal(a.total,null);
 assert.equal(logic.initial(row(9,9)).remedialrequired,'Yes');assert.throws(()=>logic.initial({}));
});
test('final processing caps remedial at ten and applies pass/fail; no-remedial uses rounded scaled total',()=>{
 const source={...row(4,4),...logic.initial(row(4,4)),remedial1:4,remedial2:3,remedial3:3,remedial4:5};let value=logic.final(source);assert.equal(value.remedialtotal,15);assert.equal(value.total,10);assert.equal(value.result,'Pass');
 value=logic.final({...source,remedial1:1,remedial2:1,remedial3:1,remedial4:1});assert.equal(value.total,4);assert.equal(value.result,'Fail');
 value=logic.final({...row(10,11),...logic.initial(row(10,11))});assert.equal(value.total,11);assert.equal(value.result,'Pass');assert.throws(()=>logic.final({stage:'Draft'}));
});

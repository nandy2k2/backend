const {test}=require('node:test'),assert=require('node:assert/strict'),logic=require('./examrollTypeUpload');
test('identity distinguishes category and paper type and falls back to course type',()=>{
 assert.notEqual(logic.identity({type:'Major',papertype:'Theory'}),logic.identity({type:'Major',papertype:'Practical'}));
 assert.notEqual(logic.identity({type:'Major',papertype:'Theory'}),logic.identity({type:'Minor',papertype:'Theory'}));
 assert.equal(logic.identity({type:'Major',papertype:'Practical'}),logic.identity({type:' major ',coursetype:' practical '}));
});
test('new bulk importer inserts all rows including identical repeats without lookups or upserts',async()=>{
 const Model=require('../Models/conductexamrollds'),controller=require('../controllers/conductexamctlrds');
 const old={init:Model.init,find:Model.find,create:Model.create,upsert:Model.findOneAndUpdate,createIndex:Model.collection.createIndex,indexes:Model.collection.indexes,dropIndex:Model.collection.dropIndex};let created=0,dropped=0;const stored=new Map();
 try{
  Model.init=async()=>{};Model.collection.createIndex=async()=>{created++;};Model.collection.indexes=async()=>[{name:'old_identity',unique:true,key:Object.fromEntries(Object.keys(logic.base({})).map(key=>[key,1]))}];Model.collection.dropIndex=async name=>{assert.equal(created,2);assert.equal(name,'old_identity');dropped++;};Model.find=()=>({lean:async()=>[]});
  Model.find=()=>{throw Error('Duplicate lookup must not occur');};Model.findOneAndUpdate=()=>{throw Error('Upsert must not occur');};
  Model.create=async payload=>{assert.equal(payload.colid,30);assert(payload.uploadtypekey);stored.set(payload.uploadtypekey,payload);return {...payload,_id:'id'};};
  const base={academicyear:'2026-27',regulation:'R',exam:'Final',examcode:'E',program:'BSc',programcode:'P',type:'Major',subject:'Chemistry',semester:'1',course:'Chemistry',coursecode:'C1',student:'Student',regno:'R1'};
  const res={status(code){this.code=code;return this;},json(data){this.data=data;}};
  await controller.bulkExamRolls({typeAware:true,body:{colid:30,items:[{...base,papertype:'Theory'},{...base,papertype:'Practical'},{...base,papertype:'Theory',remarks:'Updated'}]}},res);
  assert.equal(res.data.saved,3,JSON.stringify(res.data));assert.equal(stored.size,3);assert.equal(dropped,1);
  await controller.bulkExamRolls({typeAware:true,body:{colid:30,items:[{...base,papertype:'Theory'}]}},res);assert.equal(stored.size,4);
 }finally{Model.init=old.init;Model.find=old.find;Model.create=old.create;Model.findOneAndUpdate=old.upsert;Model.collection.createIndex=old.createIndex;Model.collection.indexes=old.indexes;Model.collection.dropIndex=old.dropIndex;}
});

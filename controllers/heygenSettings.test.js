const {test}=require('node:test'),assert=require('node:assert/strict'),Config=require('../Models/heygensettingsds'),router=require('./heygenSettings');
test('settings reads and writes use authenticated colid, preserve blank keys and return no secret',async()=>{
 const previous={find:Config.findOne,update:Config.findOneAndUpdate};let readScope,writeScope,update;
 const saved={keycipher:'encrypted-secret',active:'Yes',voiceid:'voice1',model:'heygen-avatar-6-turbo'};
 const req={actor:{colid:30,email:'admin@example.invalid'},body:{colid:999,apikey:'',active:'Yes',voiceid:'voice1',model:'heygen-avatar-6-turbo'}},res={json(v){this.data=v;return this;},status(n){this.code=n;return this;}};
 try{
  Config.findOne=q=>{readScope=q;return {select:()=>({lean:async()=>saved})};};
  Config.findOneAndUpdate=(q,u)=>{writeScope=q;update=u;return {select:()=>({lean:async()=>saved})};};
  await router.stack.find(l=>l.route?.path==='/'&&l.route.methods.get).route.stack[0].handle(req,res);assert.equal(readScope.colid,30);assert.equal(res.data.hasKey,true);assert.equal(JSON.stringify(res.data).includes('encrypted-secret'),false);
  await router.stack.find(l=>l.route?.path==='/'&&l.route.methods.post).route.stack[0].handle(req,res);assert.equal(writeScope.colid,30);assert.equal(update.$set.keycipher,undefined);assert.equal(update.$setOnInsert.colid,30);assert.equal(update.$set.updatedby,'admin@example.invalid');assert.equal(res.data.keycipher,undefined);
 }finally{Config.findOne=previous.find;Config.findOneAndUpdate=previous.update;}
});
test('key-only setup is tenant scoped and does not require or overwrite voice selection',async()=>{
 const heygen=require('../services/heygen'),old={update:Config.findOneAndUpdate,seal:heygen.seal};let filter,change;
 try{
  heygen.seal=(value,colid)=>{assert.equal(value,'setup-key');assert.equal(colid,30);return 'encrypted';};Config.findOneAndUpdate=async(q,u)=>{filter=q;change=u;};
  const req={actor:{colid:30,email:'admin@example.invalid'},body:{colid:999,apikey:'setup-key'}},res={json(v){this.data=v;},status(n){this.code=n;return this;}};
  await router.stack.find(l=>l.route?.path==='/key').route.stack[0].handle(req,res);
  assert.deepEqual(filter,{colid:30});assert.equal(change.$set.keycipher,'encrypted');assert.equal(change.$set.voiceid,undefined);assert.equal(change.$set.active,undefined);assert.equal(change.$setOnInsert.active,'No');assert.deepEqual(res.data,{hasKey:true});
 }finally{Config.findOneAndUpdate=old.update;heygen.seal=old.seal;}
});

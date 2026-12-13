const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),logic=require('../services/libraryReturn');
const issue={_id:'issue',colid:42,status:'Issued',student:'Anita',regno:'R1',email:'anita@test',accessionno:'B1',title:'Physics',category:'General',libraryid:'library',bookid:'book',issuedate:new Date('2026-12-01'),duedate:new Date('2026-12-10T00:00:00Z'),updatedAt:new Date('2026-12-01')};
const rule={_id:'fine',fineperday:10,graceperioddays:1,maxfine:100};
test('fine uses Indian calendar days, grace days and cap without charging same-day time differences',()=>{
 assert.equal(logic.calculate(issue,rule,logic.returnDate('2026-12-10')).fineamount,0);
 const p=logic.calculate(issue,rule,logic.returnDate('2026-12-13'));assert.equal(p.latedays,3);assert.equal(p.billabledays,2);assert.equal(p.fineamount,20);
 assert.equal(logic.calculate(issue,rule,logic.returnDate('2026-12-30')).fineamount,100);
 assert.equal(logic.calculate(issue,null,logic.returnDate('2026-12-13')).fineamount,0);
 assert.equal(logic.day('2026-12-09T18:30:00Z'),'2026-12-10');
 for(const value of ['2026-02-30','bad','13/12/2026'])assert.throws(()=>logic.returnDate(value));
});
test('fine quote changes if the policy or due date changes and ledger has return date as due date',()=>{
 const d=logic.returnDate('2026-12-13'),q=logic.calculate(issue,rule,d);
 assert.notEqual(logic.calculate(issue,{...rule,fineperday:20},d).quote,q.quote);
 assert.notEqual(logic.calculate({...issue,duedate:new Date('2026-12-11')},rule,d).quote,q.quote);
 const entry=logic.ledger(issue,{academicyear:'2026-27',program:'Science',institution:'College'},20,d,'librarian@test');
 assert.equal(entry.colid,42);assert.equal(entry.duedate.toISOString(),'2026-12-12T18:30:00.000Z');assert.equal(entry.amount,20);assert.equal(entry.balance,20);assert.equal(entry.paid,0);assert.equal(entry.feecategory,'Library Fine');assert.equal(entry.feeid,'LIBRARY-FINE-issue');
});
function fixture({failBook=false}={}){
 const row={...issue,save:async()=>{},toObject(){return {...this};}},writes=[],queries=[];
 const chain=value=>({session(){return this;},lean:async()=>value,then:(resolve,reject)=>Promise.resolve(value).then(resolve,reject)});
 const session={withTransaction:async fn=>{const before={...row};try{await fn();}catch(e){Object.assign(row,before);writes.length=0;throw e;}},endSession:async()=>{}};
 const deps={mongoose:{isValidObjectId:v=>['issue','book','library'].includes(v),startSession:async()=>session},
 '../Models/libraryissueds':{findOne:q=>{queries.push(q);return chain(q.colid===42?row:null);}},
 '../Models/libraryfinecategoryds':{findOne:q=>{queries.push(q);return chain(rule);}},
 '../Models/user':{findOne:q=>{queries.push(q);return chain({academicyear:'2026-27',institution:'College'});}},
 '../Models/ledgerstud':{create:async(d,o)=>{assert.equal(o.session,session);writes.push({ledger:d[0]});return [{_id:'ledger'}];}},
 '../Models/librarybookds':{updateOne:async(q,u,o)=>{assert.equal(o.session,session);writes.push({book:q,update:u});if(failBook)throw Error('Write failed');return {matchedCount:1};}},
 '../services/libraryReturn':logic};
 const module={exports:{}};vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/libraryCirculation'),'utf8'),{module,exports:module.exports,require:n=>deps[n],Date,Number,String,Error,RegExp,Object});
 return {row,writes,queries,async call(action,body){const r={code:200,status(n){this.code=n;return this;},json(value){this.data=value;return this;}};await module.exports[action]({body},r);return r;}};
}
const request={colid:42,id:'issue',returndate:'2026-12-13',user:'librarian@test'};
test('preview is read-only; confirmation recomputes fine and atomically updates issue, book and student ledger',async()=>{
 const f=fixture(),preview=await f.call('preview',request);assert.equal(preview.code,200);assert.equal(preview.data.fineamount,20);assert.equal(f.writes.length,0);
 const r=await f.call('returnBook',{...request,quote:preview.data.quote,fineamount:0});assert.equal(r.code,200,r.data.message);assert.equal(r.data.fineamount,20);assert.equal(f.row.status,'Returned');assert.equal(f.row.ledgerid,'ledger');
 assert.equal(f.writes[0].ledger.balance,20);assert.equal(f.writes[0].ledger.duedate.toISOString(),'2026-12-12T18:30:00.000Z');assert.equal(f.writes[1].update.$set.status,'Available');
 assert.ok(f.queries.every(q=>q.colid===42));const again=await f.call('returnBook',request);assert.equal(again.code,409);assert.equal(f.writes.length,0);
});
test('stale confirmation, tenant mismatch, invalid date and earlier return date cannot create charges',async()=>{
 for(const body of [{...request,quote:'stale'},{...request,colid:99},{...request,returndate:'bad'},{...request,returndate:'2026-11-01'}]){
  const f=fixture(),r=await f.call('returnBook',body);assert.notEqual(r.code,200);assert.equal(f.writes.length,0);
 }
});
test('book write failure rolls back charge and return; on-time return creates no ledger entry',async()=>{
 const f=fixture({failBook:true}),r=await f.call('returnBook',request);assert.equal(r.code,400);assert.equal(f.row.status,'Issued');assert.equal(f.writes.length,0);
 const timely=fixture(),t=await timely.call('returnBook',{...request,returndate:'2026-12-10'});assert.equal(t.code,200);assert.equal(t.data.fineamount,0);assert.ok(timely.writes.every(w=>!w.ledger));
});

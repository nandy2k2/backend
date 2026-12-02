const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const copy=value=>JSON.parse(JSON.stringify(value));
function fixture(){
 let state={prs:[{_id:'pr1',colid:42,prnumber:'PR1',requestedbyemail:'buyer@test.com',categoryapprovalstatus:'Unrouted',status:'Submitted'}],items:[{_id:'i1',colid:42,prnumber:'PR1',category:'Stationery',itemname:'Paper',quantity:10,estimatedprice:20}],workflows:[{_id:'w1',colid:42,categorykey:'stationery',active:'Yes',levels:[{level:1,approveremail:'first@test.com'},{level:2,approveremail:'second@test.com'}]}],masters:[{_id:'m1',colid:42,itemname:'Paper',itemcode:'P',category:'Stationery',unit:'Ream'}]};
 const calls=[];let queue=Promise.resolve();
 const match=(row,query)=>Object.entries(query).every(([key,value])=>value&&typeof value==='object'?value.$in?value.$in.includes(row[key]):true:String(row[key])===String(value));
 const chain=value=>({session(){return this;},lean:async()=>copy(value),then(resolve,reject){return Promise.resolve(value).then(resolve,reject);}});
 const model=key=>({find(query){calls.push(query);return chain(state[key].filter(row=>match(row,query)));},findOne(query){calls.push(query);return chain(state[key].find(row=>match(row,query))||null);},findOneAndUpdate(query,update){calls.push(query);const row=state[key].find(row=>match(row,query));if(row){Object.assign(row,update.$set||{});for(const [field,n] of Object.entries(update.$inc||{}))row[field]=(row[field]||0)+n;}return chain(row||null);},async updateOne(query,update){return this.findOneAndUpdate(query,update);},async insertMany(rows){state[key].push(...rows.map((row,i)=>({_id:`new${i}`,...row})));}});
 const models={PR:model('prs'),Item:model('items'),Workflow:model('workflows'),Master:model('masters')};
 const dependencies={mongoose:{startSession:async()=>({endSession:async()=>{},withTransaction:async callback=>{const operation=queue.then(async()=>{const before=copy(state);try{return await callback();}catch(error){state=before;throw error;}});queue=operation.catch(()=>{});return operation;}})},'../Models/storeprrequestds2':models.PR,'../Models/storeprrequestitemsds2':models.Item,'../Models/purchase2prcategoryworkflow':models.Workflow,'../Models/itemmasterds2':models.Master,'./purchase2PrCreation':{save:async(_,key,payload)=>{const pr={_id:'newpr',prnumber:'NEWPR',...payload};state.prs.push(pr);return pr;}}};
 const module={exports:{}};vm.runInNewContext(fs.readFileSync(require.resolve('../services/purchase2PrCategoryApproval'),'utf8'),{module,require:name=>dependencies[name]});
 return {service:module.exports,state:()=>state,calls,async route(){return module.exports.route(state.prs[0],{});}};
}
const actor=email=>({colid:42,email,name:email,admin:false});
const body=(level,quantity=8)=>({action:'approve',level,comments:'Reviewed',items:[{id:'i1',quantity,comments:'Adjusted after review'}]});
test('matching workflow snapshots levels, preserves edits through each approval and finishes ready for assignment',async()=>{
 const f=fixture();await f.route();assert.equal(f.state().prs[0].categorylevel,1);assert.equal(f.state().prs[0].status,'Pending category approval');
 f.state().workflows[0].levels=[];
 await f.service.action(actor('first@test.com'),'pr1',body(1));
 assert.equal(f.state().prs[0].categorylevel,2);assert.equal(f.state().items[0].quantity,8);assert.equal(f.state().items[0].requestedquantity,10);assert.equal(f.state().items[0].estimatedtotal,160);
 await f.service.action(actor('second@test.com'),'pr1',body(2,6));
 const pr=f.state().prs[0];assert.equal(pr.status,'Approved');assert.equal(pr.totalamount,120);assert.equal(pr.categoryapprovalstatus,'Approved');assert.equal(pr.categoryapprovalhistory.length,2);assert.match(pr.categoryapprovalcomments,/Reviewed/);assert.equal(pr.categoryapprovalhistory[1].items[0].previousquantity,8);
});
test('no active workflow skips approval and proceeds directly to PO assignment',async()=>{
 const f=fixture();f.state().workflows[0].active='No';const pr=await f.route();assert.equal(pr.status,'Approved');assert.equal(pr.categoryapprovalstatus,'Not required');
});
test('only current approver and institution may act; stale or duplicate approval is rejected',async()=>{
 const f=fixture();await f.route();await assert.rejects(f.service.action(actor('second@test.com'),'pr1',body(1)),/not assigned/);
 await assert.rejects(f.service.action({...actor('first@test.com'),colid:99},'pr1',body(1)),/not pending/);
 const results=await Promise.allSettled([f.service.action(actor('first@test.com'),'pr1',body(1)),f.service.action(actor('first@test.com'),'pr1',body(1))]);
 assert.equal(results.filter(row=>row.status==='fulfilled').length,1);assert.equal(f.state().prs[0].categoryapprovalhistory.length,1);
});
test('invalid quantities rollback, rejection requires comments and blocks subsequent approval',async()=>{
 const f=fixture();await f.route();for(const qty of [0,-1,'bad'])await assert.rejects(f.service.action(actor('first@test.com'),'pr1',body(1,qty)),/positive quantity/);
 assert.equal(f.state().items[0].quantity,10);
 await assert.rejects(f.service.action(actor('first@test.com'),'pr1',{...body(1),action:'reject',comments:''}),/rejection comments/);
 await f.service.action(actor('first@test.com'),'pr1',{...body(1),action:'reject'});assert.equal(f.state().prs[0].status,'Rejected');await assert.rejects(f.service.action(actor('first@test.com'),'pr1',body(1)),/not pending/);
});
test('atomic create takes category from institutional item master and ignores spoofed routing fields',async()=>{
 const f=fixture();const pr=await f.service.create(actor('buyer@test.com'),{header:{storeid:'s',priority:'Normal',status:'Approved',categorylevels:[],colid:99},items:[{itemid:'m1',quantity:3,estimatedprice:10,category:'Fake'}]});
 assert.equal(pr.colid,42);assert.equal(pr.category,'Stationery');assert.equal(pr.categoryapprovalstatus,'Pending');assert.equal(f.state().items.at(-1).requestedquantity,3);
 const before=f.state().prs.length;await assert.rejects(f.service.create(actor('buyer@test.com'),{items:[{itemid:'foreign',quantity:1}]}),/valid items/);assert.equal(f.state().prs.length,before);
});
test('mixed categories and malformed levels are rejected',()=>{
 const {service}=fixture();assert.throws(()=>service.categoryOf([{category:'IT'},{category:'Furniture'}]),/same category/);assert.equal(service.categoryOf([{category:'IT'},{category:' it '}]),'IT');
 assert.throws(()=>service.validateLevels([{level:1,approveremail:'a'},{level:1,approveremail:'b'}]),/unique positive/);assert.throws(()=>service.validateLevels([]),/at least one/);
});
test('imported PRs may be submitted only by their requester and cannot be submitted twice',async()=>{
 const f=fixture();await assert.rejects(f.service.submit(actor('other@test.com'),'pr1'),/Only the requester/);
 const pr=await f.service.submit(actor('buyer@test.com'),'pr1');assert.equal(pr.categoryapprovalstatus,'Pending');
 await assert.rejects(f.service.submit(actor('buyer@test.com'),'pr1'),/already been submitted/);
});

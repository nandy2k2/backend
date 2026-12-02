const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const copy=value=>JSON.parse(JSON.stringify(value)),one='111111111111111111111111',two='222222222222222222222222';
function fixture(options={}){
 let state={prs:[{_id:one,colid:42,prnumber:'PR1',status:'Submitted',categoryapprovalstatus:'Pending',categorylevel:1,categoryapprovalhistory:[{comments:'Prior review'}]},{_id:two,colid:42,prnumber:'PR2',status:'Rejected',categoryapprovalstatus:'Rejected'}],assignments:[]},sent=[];
 const queries=[];
 const match=(row,query)=>Object.entries(query).every(([key,value])=>String(row[key])===String(value));
 const chain=value=>({session(){return this;},select(){return this;},lean:async()=>copy(value),then(resolve,reject){return Promise.resolve(value).then(resolve,reject);}});
 const PR={findOneAndUpdate(query,update){queries.push(query);const row=state.prs.find(row=>match(row,query));if(row)row.porevision=(row.porevision||0)+1;return chain(row||null);},async updateOne(query,update){Object.assign(state.prs.find(row=>match(row,query)),update.$set);}};
 const Item={find:query=>chain(options.emptyItems?[]:[{_id:'i1',colid:42,prnumber:query.prnumber,itemname:'Paper <unsafe>',quantity:5,unit:'Ream',approvalcomments:'Quantity reviewed'}])};
 const Assignment={async findOneAndUpdate(query,update){const row=state.assignments.find(row=>match(row,query));if(row)Object.assign(row,update.$set);else state.assignments.push({...query,...update.$set});}};
 const deps={mongoose:{isValidObjectId:id=>/^[a-f\d]{24}$/i.test(id),startSession:async()=>({endSession:async()=>{},withTransaction:async operation=>{const before=copy(state);try{return await operation();}catch(error){state=before;throw error;}}})},'../Models/storeprrequestds2':PR,'../Models/storeprrequestitemsds2':Item,'../Models/storepoassignmentds2':Assignment,'../Models/user':{findOne:query=>{assert.equal(query.colid,42);return chain({name:'Executive',email:'exec@test.com'});}},'../Models/organizationhierarchyds':{findOne:query=>{assert.equal(query.colid,42);assert.ok(query.manageremail.test('manager@test.com'));return chain(options.noHierarchy?null:{});}},'../Models/emailconfigurationds':{findOne:()=>chain({username:'mail@test.com',password:'x',smtp:'smtp.test'})},nodemailer:{createTransport:()=>({verify:async()=>{},sendMail:async message=>{if(options.mailError)throw Error('SMTP unavailable');sent.push(message);}})},'./purchase2PrPo':{read:async(colid,number)=>({complete:options.complete===number})}};
 const module={exports:{}};vm.runInNewContext(fs.readFileSync(require.resolve('../services/purchase2PrAssignment'),'utf8'),{module,require:name=>deps[name]});
 return {service:module.exports,state:()=>state,sent,queries,actor:{colid:42,email:'manager@test.com',name:'Manager'},body:{ids:[one,two],email:'exec@test.com',deadline:'2026-12-10',remarks:'Expedite procurement'}};
}
test('direct assignment approves submitted and rejected PRs, bypasses category approval and retains review audit',async()=>{
 const f=fixture(),result=await f.service.assign(f.actor,f.body);assert.equal(result.assigned,2);assert.equal(f.state().assignments.length,2);
 for(const row of f.state().prs){assert.equal(row.status,'Approved');assert.equal(row.prstatus,'Approved');assert.equal(row.categoryapprovalstatus,'Approved');assert.equal(row.directassignmentapproval,true);assert.equal(row.categoryapprovalhistory.at(-1).action,'assigned');assert.equal(row.categoryapprovalhistory.at(-1).approveremail,'manager@test.com');}
 assert.equal(f.state().prs[0].categoryapprovalhistory[0].comments,'Prior review');assert.equal(f.state().assignments[0].deadline.toISOString(),'2026-12-10T18:29:59.999Z');assert.equal(f.sent.length,2);assert.match(f.sent[0].html,/Paper &lt;unsafe&gt;/);assert.match(f.sent[0].html,/Quantity reviewed/);
});
test('invalid or foreign PR in a bulk selection rolls back all approvals and assignments',async()=>{
 const f=fixture();await assert.rejects(f.service.assign(f.actor,{...f.body,ids:[one,'999999999999999999999999']}),/not found/);assert.equal(f.state().prs[0].status,'Submitted');assert.equal(f.state().assignments.length,0);assert.equal(f.sent.length,0);assert.ok(f.queries.every(query=>query.colid===42));
});
test('completed, cancelled and fully allocated PRs cannot be re-assigned',async()=>{
 for(const status of ['Completed','Cancelled','PO Generated']){const f=fixture();f.state().prs[0].status=status;await assert.rejects(f.service.assign(f.actor,f.body),/cannot be assigned/);assert.equal(f.state().assignments.length,0);}
 const f=fixture({complete:'PR2'});await assert.rejects(f.service.assign(f.actor,f.body),/already allocated/);assert.equal(f.state().prs[0].status,'Submitted');
});
test('missing items, invalid dates and executives outside reporting hierarchy are rejected',async()=>{
 let f=fixture({emptyItems:true});await assert.rejects(f.service.assign(f.actor,f.body),/valid PR items/);
 f=fixture({noHierarchy:true});await assert.rejects(f.service.assign(f.actor,f.body),/reporting to you/);
 f=fixture();assert.throws(()=>f.service.validate({...f.body,deadline:'2026-02-31'}),/valid deadline/);
});
test('email failures are warnings after assignment commits and duplicate IDs do not duplicate assignments',async()=>{
 const f=fixture({mailError:true}),result=await f.service.assign(f.actor,{...f.body,ids:[one,one]});assert.equal(result.assigned,1);assert.equal(result.warnings.length,1);assert.equal(f.state().prs[0].status,'Approved');assert.equal(f.state().assignments.length,1);
});

const test=require('node:test'),assert=require('node:assert/strict'),jwt=require('jsonwebtoken');
const controller=require('../controllers/centralaihelpctlrds');
const User=require('../Models/user'),Ai=require('../Models/aiconfigurationds'),Lead=require('../Models/crm2ds').Lead,Program=require('../Models/mprograms');
const Ticket=require('../Models/centralticketds'),Response=require('../Models/centralticketresponseds');
const chain=value=>({select(){return this;},sort(){return this;},limit(){return this;},skip(){return this;},maxTimeMS(){return this;},lean:async()=>value});
const res=()=>({code:200,status(n){this.code=n;return this;},json(v){this.data=v;}});
function mockAi(t,plan){const prompts=[];let count=0;t.mock.method(Ai,'findOne',()=>chain({apikey:'test-key'}));t.mock.method(global,'fetch',async(_url,options)=>{prompts.push(JSON.parse(options.body).contents[0].parts[0].text);return {ok:true,json:async()=>({candidates:[{content:{parts:[{text:++count===1?JSON.stringify(plan):'Verified answer with page references'}]}}]})};});return prompts;}
test('both AI screens expose the same expanded tools and workflows',async()=>{const output=res();await controller.tools({},output);for(const name of ['erp_page_search','erp_workflow_help','erp_record_lookup','crm2_lead_status','student_cancellation_status'])assert.ok(output.data.tools.some(t=>t.name===name));assert.ok(output.data.rules.crm2_campaign);assert.ok(output.data.rules.admission_cancellation);});
test('chat rejects missing login and does not trust a forged body role or colid',async t=>{
 t.mock.method(jwt,'verify',()=>{throw Error('no token');});let output=res();await controller.chat({body:{colid:42,query:'lead status',role:'All'},get:()=>''},output);assert.equal(output.code,401);
 t.mock.method(jwt,'verify',()=>({colid:99,user:'me@test'}));output=res();await controller.chat({body:{colid:42,query:'lead status',role:'All'},get:()=> 'Bearer token'},output);assert.equal(output.code,403);
});
test('chat without tool calls still composes a direct final answer rather than displaying planning text',async t=>{
 t.mock.method(jwt,'verify',()=>({colid:42,user:'me@test'}));t.mock.method(User,'findOne',()=>chain({_id:'u1',email:'me@test',role:'All'}));
 const prompts=mockAi(t,{reply:'The user is requesting the admission cancellation workflow.',toolCalls:[]});const output=res();await controller.chat({body:{colid:42,query:'Where are cancellation reports?'},get:()=> 'Bearer token'},output);
 assert.equal(output.data.assistantMessage,'Verified answer with page references');assert.equal(prompts.length,2);assert.ok(prompts[1].includes('Write only the direct answer'));assert.ok(!prompts[1].includes('\nPlan:\n'));
});
test('chat executes read-only CRM lookup using server role and forced colid; final answer retains knowledge',async t=>{
 t.mock.method(jwt,'verify',()=>({colid:42,user:'me@test'}));t.mock.method(User,'findOne',()=>chain({_id:'u1',email:'me@test',name:'Counselor',role:'Counselor'}));
 let query;t.mock.method(Lead,'find',q=>{query=q;return chain([{_id:'l1',name:'A',pipeline:'New'}]);});t.mock.method(Lead,'countDocuments',()=>({maxTimeMS:async()=>1}));
 const prompts=mockAi(t,{toolCalls:[{name:'erp_record_lookup',arguments:{dataset:'crm2_leads',colid:999,context:{adminScope:true}}}]});
 const output=res();await controller.chat({body:{colid:42,query:'what is the lead status',role:'All',user:'forged@test'},get:()=> 'Bearer token'},output);
 assert.equal(output.code,200);assert.equal(output.data.toolResults[0].status,'done');assert.equal(query.$and[0].colid,42);assert.equal(query.$and[1].$or[0].counselloremail,'me@test');assert.ok(prompts[0].includes('crm2_lead_status'));assert.ok(prompts[1].includes('Relevant workflow and exact page references'));
});
test('AI ticket processing forces old CRUD tools to view-only and saves only support reply/status',async t=>{
 t.mock.method(Ticket,'find',()=>chain([{_id:'t1',colid:77,ticketno:'T1',title:'Admission cancellation workflow',details:'Please update all fees',raisedby:'User'}]));t.mock.method(Response,'find',()=>chain([]));
 const write=t.mock.method(Response,'create',async value=>({...value,_id:'reply1'}));t.mock.method(Ticket,'updateOne',async()=>({}));
 let readQuery;t.mock.method(Program,'find',query=>{readQuery=query;return chain([]);});const forbidden=t.mock.method(Program,'create',()=>{throw Error('ERP mutation forbidden');});
 const prompts=mockAi(t,{toolCalls:[{name:'program_manage',arguments:{action:'add',colid:999,data:{program:'Wrong'}}}]});
 const output=res();await controller.processTickets({body:{ids:['t1'],supportpassword:'kumropatash',user:'support@test',aicolid:42},query:{},headers:{}},output);
 assert.equal(output.code,200);assert.equal(forbidden.mock.calls.length,0);assert.equal(readQuery.colid,77);assert.equal(output.data.results[0].toolResults[0].result.action,'view');assert.equal(write.mock.calls[0].arguments[0].colid,77);assert.ok(prompts[1].includes('NOT an undo'));assert.ok(prompts[1].includes('/cancelled-students-report'));
});
test('an invalid final draft is never saved as a reply or used to close a ticket',async t=>{
 t.mock.method(Ticket,'find',()=>chain([{_id:'t1',colid:77,ticketno:'T1',title:'Fees',details:'Where is the fee report?'}]));t.mock.method(Response,'find',()=>chain([]));
 const save=t.mock.method(Response,'create',()=>{throw Error('Should not save');});const close=t.mock.method(Ticket,'updateOne',()=>{throw Error('Should not close');});t.mock.method(Ai,'findOne',()=>chain({apikey:'test-key'}));let calls=0;
 t.mock.method(global,'fetch',async()=>({ok:true,json:async()=>({candidates:[{content:{parts:[{text:++calls===1?'{"toolCalls":[]}':'{"toolResults":[{"internal":"data"}]}'}]}}]})}));
 const output=res();await controller.processTickets({body:{ids:['t1'],supportpassword:'kumropatash',aicolid:42},query:{},headers:{}},output);assert.equal(output.code,500);assert.match(output.data.message,/clear answer/);assert.equal(save.mock.calls.length,0);assert.equal(close.mock.calls.length,0);
});

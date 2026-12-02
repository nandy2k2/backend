const test=require('node:test'),assert=require('node:assert/strict');
const {buildDashboard,nearDeadlineEnd}=require('../services/purchase2ManagerDashboard');
const now=new Date('2026-12-02T10:00:00Z');
function fixture(){return {
 prs:[{_id:'p1',prnumber:'PR1',status:'Approved',totalamount:100},{_id:'p2',prnumber:'PR2',status:'Approved'},{_id:'p3',prnumber:'PR3',status:'Submitted'},{_id:'p4',prnumber:'PR4',status:'Approved'},{_id:'p5',prnumber:'PR5',status:'Cancelled'}],
 assignments:[{prnumber:'PR1',assignedtoemail:'b@test.com',assigneddate:'2026-11-30',deadline:'2026-12-01'},{prnumber:'PR1',assignedtoemail:'A@TEST.COM',assigneddate:'2026-12-01',deadline:'2026-12-03T18:29:59Z'},{prnumber:'PR2',assignedtoemail:'b@test.com',deadline:'2026-12-01'},{prnumber:'PR4',assignedtoemail:'a@test.com',deadline:'2026-12-01'}],
 pos:[{_id:'o1',poid:'PO1',prnumber:'PR1',creatorEmail:'a@test.com',postatus:'Draft',actualAmount:40},{_id:'o2',poid:'PO2',prnumber:'PR2',creatorEmail:'b@test.com',postatus:'Approved'},{_id:'o3',poid:'PO3',creatorEmail:'b@test.com',postatus:'Submitted',actualAmount:60},{_id:'o4',poid:'PO4',creatorEmail:'a@test.com',postatus:'Rejected'}],
 prItems:[{_id:'i1',prnumber:'PR1',quantity:10},{_id:'i2',prnumber:'PR2',quantity:5},{_id:'i3',prnumber:'PR3',quantity:2},{_id:'i4',prnumber:'PR4',quantity:1}],
 poItems:[{poid:'PO1',pritemid:'i1',quantity:4},{poid:'PO2',pritemid:'i2',quantity:5}],users:[{_id:'u1',name:'Executive A',email:'a@test.com'},{_id:'u2',name:'Executive B',email:'b@test.com'}]
};}
test('pending PR uses remaining quantity; pending PO excludes approved/rejected; deadline categories and ownership agree',()=>{
 const report=buildDashboard(fixture(),'',now);assert.equal(report.summary.pendingPr,3);assert.equal(report.summary.pendingPo,2);assert.equal(report.summary.near,1);assert.equal(report.summary.overdue,1);assert.equal(report.summary.pendingPoAmount,100);
 assert.equal(report.rows.pendingPr.find(row=>row.prnumber==='PR1').remainingquantity,6);assert.equal(report.rows.pendingPr.find(row=>row.prnumber==='PR1').executivename,'Executive A');assert.ok(!report.rows.pendingPr.some(row=>row.prnumber==='PR2'));assert.equal(report.rows.near[0].prnumber,'PR1');assert.equal(report.rows.overdue[0].prnumber,'PR4');
 assert.equal(report.breakdown.reduce((sum,row)=>sum+row.pendingPr,0),report.summary.pendingPr);
});
test('executive and unassigned filters apply consistently to cards, charts and details',()=>{
 const report=buildDashboard(fixture(),'A@TEST.COM',now);assert.deepEqual([report.summary.pendingPr,report.summary.pendingPo,report.summary.near,report.summary.overdue],[2,1,1,1]);assert.ok(Object.values(report.rows).flat().every(row=>row.executiveemail==='a@test.com'));assert.equal(report.executives.length,2);
 const unassigned=buildDashboard(fixture(),'__unassigned',now);assert.equal(unassigned.summary.pendingPr,1);assert.equal(unassigned.rows.pendingPr[0].prnumber,'PR3');assert.throws(()=>buildDashboard(fixture(),'foreign@example.com',now),/this institution/);
});
test('user master executives remain selectable even with no procurement records',()=>{
 const data=fixture();data.users.push({_id:'u3',name:'New Executive',email:'new@test.com'});const report=buildDashboard(data,'new@test.com',now);assert.equal(report.summary.pendingPr,0);assert.equal(report.summary.pendingPo,0);assert.ok(report.executives.some(row=>row.email==='new@test.com'));
});
test('cancelled/rejected PO allocations reopen PR quantities and completed PRs remain excluded',()=>{
 const data=fixture();data.pos[1].postatus='Rejected';let report=buildDashboard(data,'',now);assert.ok(report.rows.pendingPr.some(row=>row.prnumber==='PR2'));
 data.prs[1].status='Completed';report=buildDashboard(data,'',now);assert.ok(!report.rows.pendingPr.some(row=>row.prnumber==='PR2'));
});
test('near deadline ends at India midnight two days ahead, excluding past due and missing dates',()=>{
 assert.equal(nearDeadlineEnd(now).toISOString(),'2026-12-04T18:29:59.999Z');assert.equal(nearDeadlineEnd(new Date('2026-12-31T19:00:00Z')).toISOString(),'2027-01-03T18:29:59.999Z');
 const data=fixture();data.assignments[1].deadline=nearDeadlineEnd(now);assert.equal(buildDashboard(data,'',now).summary.near,1);data.assignments[1].deadline=new Date(+nearDeadlineEnd(now)+1);assert.equal(buildDashboard(data,'',now).summary.near,0);
});
test('dashboard reads are authorized and every model query is scoped to the authenticated institution',async t=>{
 const access=require('../services/purchase2PoAccess');t.mock.method(access,'staff',async()=>({colid:42,email:'all@test.com',role:'All',admin:true}));
 const models=['storeprrequestds2','storepoassignmentds2','storepoorderds2','storeprrequestitemsds2','storepoitemsds2','user'];const queries=[];
 for(const name of models)t.mock.method(require('../Models/'+name),'find',query=>{queries.push(query);return {select:()=>({lean:async()=>[]})};});
 const router=require('../controllers/purchase2ManagerDashboard');let payload;await router.stack[0].route.stack[0].handle({query:{colid:99},get:()=>''},{json(data){payload=data;},status(){return this;}});
 assert.equal(queries.length,6);assert.ok(queries.every(query=>query.colid===42));assert.equal(payload.summary.pendingPr,0);
});
test('staff without dashboard access cannot read institution procurement records',async t=>{
 t.mock.method(require('../services/purchase2PoAccess'),'staff',async()=>({colid:42,email:'user@test.com',role:'Faculty',admin:false}));
 t.mock.method(require('../Models/menuaccessds'),'exists',async()=>false);t.mock.method(require('../services/additionalAccess'),'hasPage',async()=>false);
 let reads=0;t.mock.method(require('../Models/storeprrequestds2'),'find',()=>{reads++;});
 let status;await require('../controllers/purchase2ManagerDashboard').stack[0].route.stack[0].handle({query:{}},{status(value){status=value;return this;},json(){}});
 assert.equal(status,403);assert.equal(reads,0);
});

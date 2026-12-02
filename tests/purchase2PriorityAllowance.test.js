const test=require('node:test'),assert=require('node:assert/strict');
const {allowance,priorityFilter}=require('../services/purchase2PriorityAllowance');
test('remaining allowance is scoped by institution and exact email and cannot be negative',async()=>{
 const filters=[];
 const result=await allowance({countDocuments:async filter=>{filters.push(filter);return filter.priority==='Urgent'?3:4;}},42,'buyer+one@example.com');
 assert.equal(result.Normal.remaining,null);assert.equal(result.Urgent.remaining,2);assert.equal(result.Critical.remaining,0);
 for(const filter of filters){assert.equal(filter.colid,42);assert.ok(filter.requestedbyemail.test('BUYER+ONE@example.com'));assert.ok(!filter.requestedbyemail.test('buyerone@example.com'));}
 assert.ok(filters[0].createdAt);assert.ok(filters[1].status.$nin.includes('Completed'));
});
test('weekly allowance filter matches the submission period and edits exclude the current PR',()=>{
 const filter=priorityFilter(42,'buyer@example.com','Urgent',new Date('2026-12-02T12:00:00Z'),'pr1');
 assert.equal(filter.createdAt.$gte.toISOString(),'2026-11-30T00:00:00.000Z');
 assert.equal(filter.createdAt.$lt.toISOString(),'2026-12-07T00:00:00.000Z');assert.equal(filter._id.$ne,'pr1');
});

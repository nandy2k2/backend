const test=require('node:test'),assert=require('node:assert/strict');
const {patch}=require('../services/examrollRowEdit');
test('only explicitly changed fields and their originals are returned',()=>{
 assert.deepEqual(patch({changes:{regulation:' R2 '},expected:{regulation:'R1'},colid:999}),{values:{regulation:'R2'},previous:{regulation:'R1'}});
});
test('system fields, nested selectors and missing original values are rejected',()=>{
 for(const body of [{changes:{colid:9},expected:{colid:1}},{changes:{paymentstatus:'Paid'},expected:{paymentstatus:'Unpaid'}},{changes:{regulation:{$ne:''}},expected:{regulation:'R1'}},{changes:{regulation:'R2'},expected:{}}])assert.throws(()=>patch(body));
});
test('backlogs support zero but reject invalid numbers',()=>{
 assert.equal(patch({changes:{noofbacklogs:'0'},expected:{noofbacklogs:2}}).values.noofbacklogs,0);
 for(const value of ['','-1','1.5','abc'])assert.throws(()=>patch({changes:{noofbacklogs:value},expected:{noofbacklogs:2}}));
});

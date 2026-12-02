const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('store PR priority limits are per requester; Normal unlimited, Urgent five weekly, Critical two outstanding', async()=>{
 class Schema {index(){}}
 const filters=[],locks=[];let count=0,old=null;
 const lookup=row=>({session:()=>({lean:async()=>row})});
 const models={purchase2prdailycounter:{findOneAndUpdate:async(filter)=>{locks.push(filter);return {serial:1};}}};
 const dependencies={mongoose:{Schema,models,model:name=>models[name],isValidObjectId:Boolean},'../Models/storemasterds2':{findOne:()=>lookup({institutionid:'unit'})},'../Models/academicmasterinstitutionds':{findOne:()=>lookup({shortname:'TEST'})}};
 const module={exports:{}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../services/purchase2PrCreation'),'utf8'),{module,require:name=>name==='./purchase2PriorityAllowance'?require('../services/purchase2PriorityAllowance'):dependencies[name]});
 const Model={create:async rows=>rows,findOne:()=>lookup(old),findOneAndUpdate:async(_,update)=>({...old,...update.$set}),countDocuments:filter=>{filters.push(filter);return {session:async()=>count};}};
 const save=(priority,id)=>module.exports.save(Model,'storeprrequestds2',{colid:42,storeid:'store',requestedbyemail:'Buyer@Example.com',priority,priorityjustification:'Override'},id,{});
 count=999;await save('Normal');assert.equal(filters.length,0);
 count=4;await save('Urgent');assert.equal(filters[0].colid,42);assert.ok(filters[0].requestedbyemail.test('buyer@example.com'));assert.ok(filters[0].createdAt.$gte);assert.equal(filters[0].priority,'Urgent');
 count=5;await assert.rejects(save('Urgent'),/at most 5/);
 count=1;await save('Critical');assert.ok(filters.at(-1).status.$nin.includes('PO Generated'));assert.equal(filters.at(-1).createdAt,undefined);
 count=2;await assert.rejects(save('Critical'),/at most 2 pending/);
 old={_id:'existing',priority:'Critical',requestedbyemail:'buyer@example.com',prnumber:'PR_EXISTING'};
 const before=filters.length;await save('Critical','existing');assert.equal(filters.length,before);
 old.priority='Normal';await assert.rejects(save('Critical','existing'),/at most 2 pending/);assert.equal(filters.at(-1)._id.$ne,'existing');
 assert.ok(locks.some(row=>row._id.includes('priority-lock')));
 old.categoryapprovalstatus='Pending';old.storeid='store';old.priority='Normal';
 await assert.rejects(module.exports.save(Model,'storeprrequestds2',{colid:42,status:'Approved'},'existing',{}),/Complete category approval/);
 await assert.rejects(module.exports.save(Model,'storeprrequestds2',{colid:42,categoryapprovalstatus:'Approved'},'existing',{}),/approval actions/);
 await assert.rejects(module.exports.save(Model,'storeprrequestds2',{colid:42,totalamount:999},'existing',{}),/details are locked/);
});

test('indents and store PRs share a daily institution sequence based on IST', async () => {
  let clock = '2026-11-07T18:29:59Z';
  class FixedDate extends Date { constructor() { super(clock); } }
  class Schema { index() {} }
  const counters = new Map();
  const models = {
    purchase2prdailycounter: {
      async findOneAndUpdate({ _id }) {
        const serial = (counters.get(_id) || 0) + 1;
        counters.set(_id, serial);
        return { serial };
      }
    }
  };
  const lookup = (row) => ({ session: () => ({ lean: async () => row }) });
  const dependencies = {
    mongoose: { Schema, models, model: (name) => models[name], isValidObjectId: Boolean },
    '../Models/storemasterds2': { findOne: ({ _id }) => lookup({ institutionid: _id === 'store-c' ? 'pu' : 'pcms' }) },
    '../Models/academicmasterinstitutionds': { findOne: ({ _id }) => lookup({ shortname: _id }) }
  };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve('../services/purchase2PrCreation'), 'utf8'), {
    module, require: (name) => dependencies[name], Date: FixedDate
  });
  const Model = { create: async (rows) => rows };
  const save = (key, storeid) => module.exports.save(Model, key, { colid: 10, storeid }, null, {});
  const indent = await save('storerequisitionds2', 'store-a');
  assert.equal(indent.reqid, 'PR_PCMS_2026_11_07_001');
  assert.equal(indent.requesttime, '23:59:59');
  assert.equal((await save('storeprrequestds2', 'store-b')).prnumber, 'PR_PCMS_2026_11_07_002');
  assert.equal((await save('storeprrequestds2', 'store-c')).prnumber, 'PR_PU_2026_11_07_001');
  const po = unitcode => module.exports.poNumber(10, {unitcode}, {});
  assert.deepEqual(await Promise.all([po('PCMS'),po('PCMS'),po('PU')]), ['PO_PCMS_2026_11_07_001','PO_PCMS_2026_11_07_002','PO_PU_2026_11_07_001']);
  clock = '2026-11-07T18:30:00Z';
  assert.equal((await save('storeprrequestds2', 'store-b')).prnumber, 'PR_PCMS_2026_11_08_001');
  assert.equal(await po('PCMS'), 'PO_PCMS_2026_11_08_001');
  assert.throws(() => module.exports.prefix('', new Date()), /short name/);
});

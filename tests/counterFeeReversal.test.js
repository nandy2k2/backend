const {test}=require('node:test');
const assert=require('node:assert/strict');
const {reversalItems}=require('../services/counterFeeReversal');
const id='aaaaaaaaaaaaaaaaaaaaaaaa';
test('groups receipt items by immutable ledger id, retaining paise',()=>{
  assert.deepEqual(reversalItems({totalpaid:10.3,items:[{ledgerid:id,paidamount:5.1},{ledgerid:id,paidamount:5.2}]}),[{id,amount:10.3}]);
});
test('rejects invalid links, negative payments, empty and inconsistent receipts',()=>{
  for(const receipt of [{totalpaid:1,items:[]},{totalpaid:2,items:[{ledgerid:id,paidamount:1}]},{totalpaid:-1,items:[{ledgerid:id,paidamount:-1}]},{totalpaid:1,items:[{ledgerid:'bad',paidamount:1}]}]) assert.throws(()=>reversalItems(receipt));
});

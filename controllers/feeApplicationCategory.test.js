const {test}=require('node:test'),assert=require('node:assert/strict');
const controller=require('./feeapplicationctlrds'),User=require('../Models/user'),Fees=require('../Models/fees');
test('student fee-category options and search stay colid scoped',async()=>{
 const old={distinct:User.distinct,fees:Fees.distinct,find:User.find};
 const res={status(){return this;},json(value){this.data=value;}};
 try {
  User.distinct=async(field,query)=>{assert.equal(query.colid,30);return field==='feecategory'?['Regular']:[];};Fees.distinct=async()=>[];
  await controller.getFeeApplicationOptions({query:{colid:30}},res);assert.deepEqual(res.data.studentOptions.feecategory,['Regular']);
  User.find=query=>{assert.equal(query.colid,30);assert.equal(query.feecategory,'Regular');return {select(fields){assert(fields.includes('feecategory'));return this;},sort(){return this;},limit(){return this;},lean:async()=>[]};};
  await controller.searchFeeApplicationStudents({body:{colid:30,filters:[{field:'feecategory',value:'Regular'}]}},res);assert.equal(res.data.success,true);
 }finally{User.distinct=old.distinct;Fees.distinct=old.fees;User.find=old.find;}
});

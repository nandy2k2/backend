const {test}=require('node:test'),assert=require('node:assert/strict');
const files=['accountds','financecostcenterds','academicmasterdepartmentds','academicmasterfacultyds','user','regulationcoursemapds','vendords2','purchasenewvendords','itemmasterds2','storeitemds2','purchasenewitemmasterds','projects','researchgrantapplicationds','budgetgroupds','newbudgetcategoryds','institutionbankaccountds'];
test('all twelve additional reports query only the requested tenant and explicitly exclude credential fields',async()=>{
 const models=files.map(file=>require('../Models/'+file)),old=models.map(model=>model.find);let calls=0;
 try{
  for(const model of models)model.find=query=>{assert.equal(query.colid,30);calls++;return {select(fields){assert(!/password|authenticator|secret|apikey/i.test(fields));assert(fields.trim().length);return {lean:async()=>[{_id:'record',name:'Example',institution:'College'}]};}};};
  const report=require('./additionalMasterReports').report;
  for(const view of Object.keys(require('./indirectTaxContract').additional)){const rows=await report(view,30,kind=>[{_id:kind,recordtype:kind,source:'GST workspace'}]);assert(rows.length>0);assert(rows.every(r=>r._id));}
  assert(calls>=16);
 }finally{models.forEach((model,index)=>{model.find=old[index];});}
});

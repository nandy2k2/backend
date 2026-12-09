const test=require('node:test'),assert=require('node:assert/strict');
const {translate}=require('../services/uiCloudTranslation');
const catalog=require('../config/uiTranslationCatalog.json');
const label=Object.values(catalog).find(row=>row.text==='Academic year')||Object.values(catalog)[0];
function fixture(existing=[]){const calls=[],writes=[],queries=[];return {calls,writes,queries,options:{key:'not-a-real-key',cache:{find:query=>{queries.push(query);return {lean:async()=>existing};},bulkWrite:async rows=>writes.push(...rows)},provider:async(texts,language)=>{calls.push({texts,language});return texts.map(()=> 'अनुवाद');}}};}
test('explicit consent, valid target and allowlisted IDs are mandatory; arbitrary text and secrets cannot be sent',async()=>{
 const f=fixture();for(const patch of [{consent:false},{language:'xx'},{ids:['not-a-catalog-label']},{ids:[]},{ids:Array(26).fill(label.id)}])await assert.rejects(()=>translate({colid:42,ids:[label.id],language:'hi',consent:true,...patch},f.options));
 assert.equal(f.calls.length,0);assert.equal(f.queries.length,0);
 assert.ok(Object.values(catalog).every(row=>!/(?:password|secret|api.?key)\s*[:=]|[\w.+-]+@[\w.-]+/i.test(row.text)));
});
test('provider receives public catalog text only; cache writes and queries are institution scoped',async()=>{
 const f=fixture();const result=await translate({colid:42,ids:[label.id,label.id],language:'hi',consent:true},f.options);
 assert.deepEqual(f.calls,[{texts:[label.text],language:'hi'}]);assert.equal(result[label.id],'अनुवाद');assert.equal(f.queries[0].colid,42);assert.equal(f.writes[0].updateOne.filter.colid,42);
});
test('cached translations do not call Google; missing configuration and provider failure preserve failure without caching',async()=>{
 const f=fixture([{labelid:label.id,translation:'ಕನ್ನಡ'}]);assert.equal((await translate({colid:77,ids:[label.id],language:'kn',consent:true},f.options))[label.id],'ಕನ್ನಡ');assert.equal(f.calls.length,0);
 await assert.rejects(()=>translate({colid:42,ids:[label.id],language:'hi',consent:true},{...f.options,key:''}),/not configured/);
 const failing=fixture();failing.options.provider=async()=>{throw Error('Provider unavailable');};await assert.rejects(()=>translate({colid:93,ids:[label.id],language:'hi',consent:true},failing.options));assert.equal(failing.writes.length,0);
});

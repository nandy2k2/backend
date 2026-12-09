const https=require('https');
const {convert}=require('html-to-text');
const catalog=require('../config/uiTranslationCatalog.json');
const labels=new Map(Object.values(catalog).map(row=>[row.id,row.text]));
const Cache=require('../Models/uiTranslationCacheds');
const budgets=new Map();
function google(texts,language,key){return new Promise((resolve,reject)=>{
 const req=https.request({hostname:'translation.googleapis.com',path:'/language/translate/v2',method:'POST',headers:{'Content-Type':'application/json','X-goog-api-key':key},timeout:10000},response=>{
  let body='';response.setEncoding('utf8');response.on('data',part=>{body+=part;if(body.length>500000)req.destroy(Error('Translation response too large'));});response.on('end',()=>{try{const data=JSON.parse(body);if(response.statusCode!==200)throw Error();const rows=data.data?.translations;if(!Array.isArray(rows)||rows.length!==texts.length||rows.some(row=>typeof row.translatedText!=='string'||row.translatedText.length>15000))throw Error();resolve(rows.map(row=>convert(row.translatedText,{wordwrap:false,preserveNewlines:true})));}catch{reject(Error('Google translation is unavailable. Check the backend API key, billing and quotas.'));}});
 });req.on('timeout',()=>req.destroy(Error('Google translation timed out')));req.on('error',()=>reject(Error('Google translation is unavailable')));req.end(JSON.stringify({q:texts,source:'en',target:language,format:'text'}));
});}
function reserve(colid,characters){
 const minute=Math.floor(Date.now()/60000),current=budgets.get(colid),usage=current?.minute===minute?current:{minute,characters:0,requests:0};
 if(usage.requests>=20||usage.characters+characters>20000)throw Error('Additional translation limit reached. Please try again in a minute.');
 usage.requests++;usage.characters+=characters;budgets.set(colid,usage);if(budgets.size>10000)for(const [id,row]of budgets)if(row.minute!==minute)budgets.delete(id);
}
async function translate({colid,ids,language,consent},{cache=Cache,provider=google,key}={}){
 if(consent!==true)throw Error('Additional translation must be explicitly enabled');
 if(!['hi','kn','bn','gu'].includes(language))throw Error('Unsupported target language');
 if(!Array.isArray(ids)||!ids.length||ids.length>25||ids.some(id=>typeof id!=='string'||!labels.has(id)))throw Error('Only approved interface label IDs can be translated');
 if(key===undefined)key=await require('./googleTranslationSettings').getKey(colid);
 if(!key)throw Error('Google Cloud Translation is not configured for this institution. Please contact your administrator to activate it in Settings → Google Translation configuration.');
 const unique=[...new Set(ids)],now=new Date(),existing=await cache.find({colid,language,labelid:{$in:unique},expires:{$gt:now}}).lean();
 const result=Object.fromEntries(existing.map(row=>[row.labelid,row.translation])),missing=unique.filter(id=>!result[id]);
 if(missing.length){const texts=missing.map(id=>labels.get(id));reserve(colid,texts.join('').length);const translations=await provider(texts,language,key);
  for(let i=0;i<missing.length;i++){
   const placeholders=texts[i].match(/__ARG_\d+__/g)||[];
   const returned=translations[i].match(/__ARG_\d+__/g)||[];
   if(JSON.stringify([...placeholders].sort())!==JSON.stringify(returned.sort()))throw Error('Translation did not preserve interface placeholders. Original text is retained.');
   result[missing[i]]=translations[i];
  }
  await cache.bulkWrite(missing.map(id=>({updateOne:{filter:{colid,language,labelid:id},update:{$set:{translation:result[id],expires:new Date(Date.now()+30*86400000)}},upsert:true}})));
 }
 return result;
}
module.exports={translate};

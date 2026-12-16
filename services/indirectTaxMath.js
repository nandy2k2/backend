const {datasets}=require('./indirectTaxContract');
const heads=['igst','cgst','sgst','cess'];
const text=value=>String(value??'').trim();
const paise=value=>Math.round(Number(value||0)*100);
const financialYear=period=>{if(!/^\d{4}-\d{2}$/.test(String(period||'')))return '';const start=Number(period.slice(0,4))-(Number(period.slice(5,7))<4?1:0);return start+'-'+String(start+1).slice(-2);};
function date(value){const s=text(value);if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||!Number.isFinite(Date.parse(s))||new Date(s).toISOString().slice(0,10)!==s)throw Error('Use a valid YYYY-MM-DD date');return s;}
function numeric(value,label,signed=false){if(value===''||value===null||value===undefined)return 0;const n=Number(value);if(!Number.isFinite(n)||!signed&&n<0||Math.abs(n)>1e10||Math.abs(n*100-Math.round(n*100))>0.0001)throw Error(label+': enter a '+(signed?'number':'nonnegative number')+' with at most 2 decimals');return n;}
function normalize(kind,input){
 const definition=datasets[kind];if(!definition)throw Error('Unknown dataset');const data={};
 for(const f of definition.fields){let v=input[f.key];if(f.required&&(v===undefined||v===null||text(v)===''))throw Error(f.label+' is required');
  if(f.type==='number')v=numeric(v,f.label,kind==='gstr3b');else v=text(v);
  if(f.type==='select'&&v&&!f.options.includes(v))throw Error('Invalid '+f.label);
  if(f.type==='date'&&v)v=date(v);
  if(f.type==='month'&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(v))throw Error('Use YYYY-MM tax period');
  if(v.length>4000)throw Error('Field is too long');data[f.key]=v;
 }
 for(const key of ['gstin','partygstin'])if(data[key]){data[key]=data[key].toUpperCase();if(!/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(data[key]))throw Error('Invalid '+key);}
 if(data.documentlink&&!/^https?:\/\//i.test(data.documentlink))throw Error('Provide an HTTP(S) document URL');
 if(data.effectiveto&&data.effectiveto<data.effectivefrom)throw Error('Effective to precedes effective from');
 if(kind==='registration'&&(!/^\d{2}$/.test(data.statecode)||data.gstin.slice(0,2)!==data.statecode))throw Error('State code must match registration GSTIN');
 if(kind==='taxmaster'&&data.rate>100)throw Error('Rate cannot exceed 100%');
 if(['books','gstr1','gstr2b'].includes(kind)){
  if(data.doctype!=='Invoice'&&!data.reference)throw Error('Credit/debit notes require the original document number');
  if(kind==='gstr2b'&&!data.partygstin)throw Error('Supplier GSTIN is required');
 }
 if(kind==='books'){
  if(data.rate>100)throw Error('GST rate cannot exceed 100%');
  if(data.supply==='B2B'&&!data.partygstin)throw Error('B2B requires party GSTIN');
  if(data.itc!=='Pending'&&data.itc!=='Eligible'&&!data.reason)throw Error('Explain ineligible / blocked ITC');
  if(data.supply==='Export'&&!data.exporttax)throw Error('Select export tax treatment');
  const untaxed=['Exempt','Nil rated','Non-GST'].includes(data.supply)||(data.supply==='Export'&&data.exporttax==='Without payment');
  if(untaxed&&(data.rate||data.cess||data.taxmode!=='None'))throw Error('Untaxed supply must have zero tax and tax split None');
  if(data.taxmode==='None'&&data.rate)throw Error('Tax split None requires zero rate');
  if(data.supply==='Export'&&data.exporttax==='With payment'&&data.taxmode!=='IGST')throw Error('Tax-paid exports require IGST');
  if(data.taxmode==='CGST+SGST'&&data.placeofsupply&&data.placeofsupply!==data.gstin.slice(0,2))throw Error('Intra-state tax split conflicts with place of supply');
  const tax=Math.round(paise(data.taxable)*data.rate/100);data.igst=data.taxmode==='IGST'?tax/100:0;data.cgst=data.taxmode==='CGST+SGST'?Math.floor(tax/2)/100:0;data.sgst=data.taxmode==='CGST+SGST'?(tax-Math.floor(tax/2))/100:0;
  data.tax=heads.reduce((sum,key)=>sum+paise(data[key]),0)/100;data.total=(paise(data.taxable)+paise(data.tax))/100;
 }
 if(kind==='filing'&&data.status==='Filed'&&(!data.arn||!data.fileddate))throw Error('Filed returns require ARN and filed date');
 if(kind==='payment'&&data.purpose==='Deposit'&&data.mode==='Credit')throw Error('A cash-ledger deposit cannot use ITC credit');
 return data;
}
function key(kind,d){
 const counterparty=kind==='gstr1'||kind==='books'&&d.direction==='Sales'?'':d.partygstin||d.party;
 const values=kind==='registration'?[d.gstin]:['books','gstr1','gstr2b'].includes(kind)?[d.gstin,d.direction||'',d.docdate.slice(0,4)-(Number(d.docdate.slice(5,7))<4?1:0),counterparty,d.docno,d.doctype,d.lineid]:kind==='gstr3b'?[d.gstin,d.period,d.section]:kind==='adjustment'?[d.gstin,d.period,d.bookid,d.action]:kind==='payment'?[d.gstin,d.challanno]:kind==='filing'?[d.gstin,d.period,d.returntype]:[d.name,d.taxtype||'',d.code||'',d.effectivefrom||''];
 return JSON.stringify(values.map(v=>text(v).toUpperCase()));
}
function signed(row){const sign=row.doctype==='Credit note'?-1:1;return {...row,...Object.fromEntries(['taxable',...heads,'tax','total'].map(k=>[k,sign*Number(row[k]||0)]))};}
const sum=(rows,field)=>rows.reduce((s,row)=>s+paise(row[field]),0)/100;
const tax=row=>heads.reduce((s,k)=>s+paise(row[k]),0)/100;
function aggregate(rows,fields){const map=new Map();for(const row of rows){const k=JSON.stringify(fields.map(f=>row[f]||'Not specified'));if(!map.has(k))map.set(k,{_id:k,...Object.fromEntries(fields.map(f=>[f,row[f]||'Not specified'])),count:0,records:[]});const group=map.get(k);group.count++;group.records.push(row);}return [...map.values()].map(g=>({...g,...Object.fromEntries(['taxable',...heads,'tax','total'].map(f=>[f,sum(g.records,f)]))}));}
function matchKey(r){return JSON.stringify([r.gstin,r.period,r.partygstin||'',text(r.docno).toUpperCase(),r.docdate,r.doctype]);}
function reconcile(books,portal,tolerance=1){
 const group=rows=>{const m=new Map();for(const r of rows){const k=matchKey(r);if(!m.has(k))m.set(k,[]);m.get(k).push(r);}return m;},left=group(books),right=group(portal);
 return [...new Set([...left.keys(),...right.keys()])].map(k=>{const a=left.get(k)||[],b=right.get(k)||[],base=a[0]||b[0];const differences=Object.fromEntries(['taxable',...heads].map(h=>[h+'difference',Math.round((sum(a,h)-sum(b,h))*100)/100]));const duplicate=rows=>new Set(rows.map(r=>r.lineid)).size!==rows.length;
  return {_id:k,gstin:base.gstin,period:base.period,docno:base.docno,docdate:base.docdate,doctype:base.doctype,partygstin:base.partygstin,party:base.party,status:duplicate(a)||duplicate(b)?'Duplicate lines':!a.length?'Only in statement':!b.length?'Only in books':Object.values(differences).every(n=>Math.abs(n)<=tolerance)?'Matched':'Mismatch',booktax:Math.round(a.reduce((s,r)=>s+paise(tax(r)),0))/100,statementtax:Math.round(b.reduce((s,r)=>s+paise(tax(r)),0))/100,...differences,records:[...a.map(r=>({...r,side:'Books'})),...b.map(r=>({...r,side:'Statement'}))]};
 });
}
function validateAdjustments(source,all){
 const periods=[...new Set(all.map(r=>r.period))].sort();
 for(const row of all)if(row.period<source.period)throw Error('Adjustment period cannot precede purchase');
 for(const head of heads){let reversed=0;for(const period of periods){reversed+=all.filter(r=>r.period===period).reduce((s,r)=>s+(r.action==='Reversal'?1:-1)*paise(r[head]),0);if(reversed<0||reversed>paise(source[head]))throw Error('Adjustment exceeds eligible credit or reclaim exceeds recorded reversal ('+head+')');}}
}
module.exports={heads,text,paise,date,numeric,normalize,key,signed,sum,tax,aggregate,reconcile,validateAdjustments,financialYear};

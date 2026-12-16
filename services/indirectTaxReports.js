const {heads,signed,sum,tax,aggregate,reconcile,paise,financialYear}=require('./indirectTaxMath');
const amountTotal = rows => Math.round(rows.reduce((s,r)=>s+paise(tax(r)),0))/100;
function report(view,records,journals=[]){
 const institutions=new Map(records.filter(r=>r.kind==='registration').map(r=>[r.data.gstin,r.data.institution]));
 const rows=kind=>records.filter(r=>r.kind===kind&&!r.void).map(r=>({...r.data,financialyear:financialYear(r.data.period),institution:r.data.institution||institutions.get(r.data.gstin)||'',_id:String(r._id),recordid:String(r._id),kind,revision:r.revision}));
 const books=rows('books').map(signed),sales=books.filter(r=>r.direction==='Sales'),purchase=books.filter(r=>r.direction==='Purchase');
 const adjustments=rows('adjustment').map(r=>({...r,tax:tax(r)}));
 const eligible=purchase.filter(r=>r.itc==='Eligible'&&(r.rcm!=='Yes'||r.rcmpaid==='Yes'));
 const itc=purchase.map(r=>{const related=adjustments.filter(a=>a.bookid===r._id),reversal=amountTotal(related.filter(a=>a.action==='Reversal')),reclaim=amountTotal(related.filter(a=>a.action==='Reclaim'));const allowed=r.itc==='Eligible'&&(r.rcm!=='Yes'||r.rcmpaid==='Yes');return {...r,eligiblestatus:allowed?'Eligible':r.itc==='Eligible'?'RCM payment pending':r.itc,eligiblecredit:allowed?tax(r):0,reversal,reclaim,netcredit:Math.round(((allowed?tax(r):0)-reversal+reclaim)*100)/100,records:[r,...related]};});
 let data=[],supporting=[];
 switch(view){
  case 'sales':data=sales;break;case 'purchase':data=purchase;break;
  case 'itc':case 'input':case 'eligibility':data=itc;break;
  case 'blocked':data=itc.filter(r=>r.itc==='Blocked');break;
  case 'rcm':data=purchase.filter(r=>r.rcm==='Yes');break;
  case 'output':data=aggregate([...sales.filter(r=>r.rcm!=='Yes').map(r=>({...r,liabilitytype:'Outward'})),...purchase.filter(r=>r.rcm==='Yes').map(r=>({...r,liabilitytype:'RCM'}))],['gstin','period','liabilitytype']);break;
  case 'gstr1-reconciliation':data=reconcile(sales,rows('gstr1').map(signed));break;
  case 'gstr2b-reconciliation':data=reconcile(purchase,rows('gstr2b').map(signed));break;
  case 'notes':data=[...reconcile(sales.filter(r=>r.doctype!=='Invoice'),rows('gstr1').map(signed).filter(r=>r.doctype!=='Invoice')).map(r=>({...r,_id:'Sales'+r._id,direction:'Sales'})),...reconcile(purchase.filter(r=>r.doctype!=='Invoice'),rows('gstr2b').map(signed).filter(r=>r.doctype!=='Invoice')).map(r=>({...r,_id:'Purchase'+r._id,direction:'Purchase'}))];break;
  case 'gstr3b-reconciliation':{
   const portal=rows('gstr3b'),scope=new Map([...books,...portal,...adjustments].map(r=>[r.gstin+'|'+r.period,{gstin:r.gstin,period:r.period}]));
   for(const s of scope.values())for(const section of ['Outward','RCM','ITC','Reversal','Reclaim']){
    const within=r=>r.gstin===s.gstin&&r.period===s.period;
    const source=(section==='Outward'?sales.filter(r=>r.rcm!=='Yes'):section==='RCM'?purchase.filter(r=>r.rcm==='Yes'):section==='ITC'?eligible:adjustments.filter(r=>r.action===section)).filter(within);
    const statement=portal.filter(r=>within(r)&&r.section===section);
    const differences=Object.fromEntries(heads.map(h=>[h+'difference',Math.round((sum(source,h)-sum(statement,h))*100)/100]));
    data.push({_id:s.gstin+s.period+section,...s,section,booktax:amountTotal(source),statementtax:amountTotal(statement),...differences,status:!statement.length?'Statement section missing':Object.values(differences).every(v=>Math.abs(v)<=1)?'Matched':'Mismatch',records:[...source.map(r=>({...r,side:'Books'})),...statement.map(r=>({...r,side:'Statement'}))]});
   }break;
  }
  case 'rates':data=aggregate(books,['gstin','direction','rate']);break;
  case 'hsn':data=aggregate(books,['gstin','direction','hsn']);break;
  case 'supplies':data=aggregate(sales,['gstin','supply','exporttax']);break;
  case 'reversals':data=adjustments.map(r=>({...r,netcredit:r.action==='Reversal'?-r.tax:r.tax}));break;
  case 'payments':data=rows('payment').map(r=>({...r,tax:tax(r),total:(heads.reduce((s,k)=>s+paise(r[k]),0)+paise(r.interest)+paise(r.latefee)+paise(r.penalty))/100}));break;
  case 'filing':data=rows('filing').map(r=>({...r,overdue:r.status!=='Filed'&&r.duedate<new Date().toISOString().slice(0,10)?'Yes':'No'}));break;
  case 'gl':{
   const registrations=rows('registration'),scopes=new Map([...books,...rows('payment')].map(r=>[r.gstin+r.period,{gstin:r.gstin,period:r.period}]));
   for(const j of journals)for(const registration of registrations)if(j.institution===registration.institution&&heads.some(h=>registration[h+'account']===j.account)&&Number.isFinite(new Date(j.activitydate).getTime())){const period=new Date(j.activitydate).toISOString().slice(0,7);scopes.set(registration.gstin+period,{gstin:registration.gstin,period});}
   for(const s of scopes.values())for(const head of heads){
    const registration=registrations.find(r=>r.gstin===s.gstin),account=registration?.[head+'account'];
    const within=r=>r.gstin===s.gstin&&r.period===s.period;
    const accrual=[...sales.filter(r=>r.rcm!=='Yes'),...purchase.filter(r=>r.rcm==='Yes')].filter(within),paid=rows('payment').filter(r=>within(r)&&r.purpose==='Discharge');
    const linked=journals.filter(j=>account&&j.account===account&&j.institution===registration.institution&&Number.isFinite(new Date(j.activitydate).getTime())&&new Date(j.activitydate).toISOString().slice(0,7)===s.period);
    const debitcredit=j=>Number(j.credit||0)-Number(j.debit||0);
    const ledger=linked.reduce((sum,j)=>sum+Math.round(debitcredit(j)*100),0)/100;
    const expected=Math.round((sum(accrual,head)-sum(paid,head))*100)/100;
    data.push({_id:s.gstin+s.period+head,...s,head:head.toUpperCase(),account:account||'',institution:registration?.institution||'',expected,ledger,difference:Math.round((expected-ledger)*100)/100,status:!account?'GL mapping missing':linked.some(j=>!Number.isFinite(j.credit)&&!Number.isFinite(j.debit))?'Debit/credit data missing':Math.abs(expected-ledger)<=1?'Matched movement':'Movement mismatch',records:[...accrual,...paid,...linked.map(j=>({...j,_id:String(j._id),kind:'General ledger'}))]});
   }break;
  }
  case 'audit':data=aggregate(books,['gstin','period','direction','supply']);supporting=[...adjustments,...rows('filing'),...rows('payment')];break;
  default:throw Error('Unknown GST report');
 }
 return {rows:data.map(row=>row.period?{...row,financialyear:financialYear(row.period)}:row),supporting};
}
module.exports={report};

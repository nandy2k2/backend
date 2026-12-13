const stages=['fees','library','hostel','hod'];
const text=v=>typeof v==='string'?v.trim():'';
const number=v=>Number.isFinite(Number(v))?Number(v):0,round=v=>Math.round((v+Number.EPSILON)*100)/100;
const fields=['academicyear','student','email','regno','institution','department','program','programcode','regulation','semester','section','status',...stages.map(s=>s+'status')];
const path=f=>f.endsWith('status')&&f!=='status'?'stages.'+f.slice(0,-6)+'.status':f;
const profile=u=>Object.fromEntries(['email','regno','institution','department','program','programcode','regulation','semester','section'].map(k=>[k,text(u[k])]));
function outcome(value){return stages.every(s=>value[s]?.status==='Approved')?'Approved':stages.some(s=>value[s]?.status==='Rejected')?'Rejected':'Pending';}
function date(value,end=false){if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)throw Error('Select a valid date range');return new Date(value+(end?'T23:59:59.999+05:30':'T00:00:00+05:30'));}
function filters(body,colid){
 const q={colid};if(!text(body.academicyear))throw Error('Select academic year');q.academicyear=text(body.academicyear);
 for(const f of Array.isArray(body.filters)?body.filters:[]){if(!fields.includes(f.field)||f.field==='academicyear'||!Array.isArray(f.values)||!f.values.length||f.values.length>200||f.values.some(v=>typeof v!=='string'||v.length>300))throw Error('Select valid filters');q[path(f.field)]={$in:f.values};}
 if(body.from||body.to){if(body.from&&body.to&&body.from>body.to)throw Error('From date must not be after to date');q.submittedat={...(body.from?{$gte:date(body.from)}:{}),...(body.to?{$lte:date(body.to,true)}:{})};}
 return q;
}
function feeSummary(rows){
 const groups=new Map(),total={amount:0,paid:0,concession:0,balance:0,outstanding:0,credit:0,items:0};
 for(const r of rows){if(r.feetransferretired===true)continue;const key=(r.academicyear||'(Not specified)')+' / Semester '+(r.semester||'(Not specified)');
  if(!groups.has(key))groups.set(key,{label:key,...Object.fromEntries(Object.keys(total).map(k=>[k,0]))});const g=groups.get(key),balance=number(r.balance);
  const values={amount:number(r.amount),paid:number(r.paid),concession:number(r.concession),balance,outstanding:Math.max(balance,0),credit:Math.max(-balance,0),items:1};
  for(const k of Object.keys(total)){g[k]+=values[k];total[k]+=values[k];}
 }
 const normalize=r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,typeof v==='number'?round(v):v]));
 return {total:normalize(total),semesters:[...groups.values()].map(normalize)};
}
function librarySummary(rows,now=new Date()){
 const issued=rows.filter(r=>/^Issued$/i.test(text(r.status))),other=rows.filter(r=>!['issued','returned'].includes(text(r.status).toLowerCase()));
 const day=require('./libraryReturn').day;
 return {transactions:rows.length,issued:issued.length,returned:rows.filter(r=>/^Returned$/i.test(text(r.status))).length,overdue:issued.filter(r=>r.duedate&&Number.isFinite(new Date(r.duedate).getTime())&&day(r.duedate)<day(now)).length,fines:round(rows.reduce((n,r)=>n+number(r.fineamount),0)),unknownstatus:other.length};
}
function attendanceSummary(rows){
 const groups=new Map();for(const r of rows){const key=[r.source,r.academicyear||r.year,r.semester,r.coursecode||r.course].join('|');if(!groups.has(key))groups.set(key,{source:r.source,academicyear:r.academicyear||r.year||'',semester:r.semester||'',course:r.course||'',coursecode:r.coursecode||'',present:0,total:0});const g=groups.get(key);g.total++;if(number(r.attendance)===1)g.present++;}
 return [...groups.values()].map(g=>({...g,absent:g.total-g.present,percentage:round(g.total?g.present/g.total*100:0)}));
}
function concern(stage,summary){if(stage==='fees')return number(summary.total?.outstanding)>0;if(stage==='library')return number(summary.issued)>0||number(summary.unknownstatus)>0;if(stage==='hostel')return number(summary.active)>0;return number(summary.openDisciplinary)>0;}
function review(stage,status,comments,summary){if(!stages.includes(stage)||!['Approved','Rejected'].includes(status))throw Error('Select a valid clearance decision');if(text(comments).length>4000)throw Error('Comments must not exceed 4000 characters');if((status==='Rejected'||concern(stage,summary))&&!text(comments))throw Error('Comments are required for rejection or approval with pending items');}
module.exports={stages,text,number,round,fields,path,profile,outcome,date,filters,feeSummary,librarySummary,attendanceSummary,concern,review};

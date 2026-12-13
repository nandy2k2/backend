const kinds={nd:'NoDues',disciplinary:'Disciplinary'};
const text=v=>typeof v==='string'?v.trim():'';
const escaped=v=>text(v).replace(/[.*+?^$()|[\]\\{}]/g,'\\$&');
const profile=u=>({employeeid:u._id,employee:text(u.name),employeeemail:text(u.email),employeerole:text(u.role),institution:text(u.institution),department:text(u.department),designation:text(u.designation)});
const fields=['employee','employeeemail','employeerole','institution','department','designation','title','status','actionstatus','workflowname','initiator'];
const userFields=['name','email','role','institution','department','designation'];
function filters(body,allowed=fields){
 const q={};for(const f of Array.isArray(body.filters)?body.filters:[]){if(!allowed.includes(f.field)||!Array.isArray(f.values)||!f.values.length||f.values.length>200||f.values.some(v=>typeof v!=='string'||v.length>300))throw Error('Choose valid search filters');q[f.field]={$in:f.values};}return q;
}
function date(v){if(typeof v!=='string'||!v||!Number.isFinite(Date.parse(v))||!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(v)||new Date(v.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10)!==v.slice(0,10))throw Error('Enter a valid date and time with timezone');return new Date(v);}
function range(body){
 if(!body.from&&!body.to)return {};
 const parse=(v,end)=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||new Date(v+'T00:00:00Z').toISOString().slice(0,10)!==v)throw Error('Select a valid date range');return new Date(v+(end?'T23:59:59.999+05:30':'T00:00:00+05:30'));};
 if(body.from&&body.to&&body.from>body.to)throw Error('From date must not be after to date');
 return {createdAt:{...(body.from?{$gte:parse(body.from,false)}:{}),...(body.to?{$lte:parse(body.to,true)}:{})}};
}
function documents(value=[]){if(!Array.isArray(value)||value.length>20)throw Error('Add up to 20 documents');return value.map(d=>{const raw=text(d.url);if(!raw||raw.length>2000)throw Error('Enter a valid document link');const u=new URL(raw);if(!['https:','http:'].includes(u.protocol)||u.username||u.password)throw Error('Use HTTP/HTTPS document links without embedded credentials');return {name:text(d.name).slice(0,200)||'Document',url:u.href};});}
function content(b,required=false){
 const title=text(b.title),description=text(b.description);
 if(!title||title.length>250||description.length>20000||(required&&!description))throw Error('Enter title and description (up to 250 and 20000 characters respectively)');
 return {title,description,eventdate:date(b.eventdate),documents:documents(b.documents)};
}
function comment(b,required=false){const value=text(b.text);const files=documents(b.documents);if(value.length>20000||(required&&!value&&!files.length))throw Error('Enter comments/clarification or attach a document');return {text:value,documents:files};}
function matches(flow,employee){return flow.active==='Yes'&&(!flow.roles?.length||flow.roles.includes(employee.role))&&(!flow.institution||flow.institution===employee.institution)&&(!flow.department||flow.department===employee.department);}
function route(flow,people,employeeid){
 if(!flow?.levels?.length||flow.levels.length>15)throw Error('Configure between 1 and 15 approval levels');
 const ids=flow.levels.map(l=>String(l.userid));if(new Set(ids).size!==ids.length)throw Error('An approver cannot appear at multiple levels');
 return flow.levels.map(l=>{const p=people.find(p=>String(p._id)===String(l.userid));if(!p||/^Student$/i.test(p.role)||String(p._id)===String(employeeid)||!p.email||p.status===0||/^yes$/i.test(p.isdisabled||''))throw Error('Each level needs an enabled different employee as approver; the subject cannot approve their own case');if(text(l.title).length>160)throw Error('Level titles must not exceed 160 characters');return {userid:String(p._id),name:p.name,email:p.email,title:text(l.title)||'Approval'};});
}
function approve(row,actorid,decision){
 if(row.status!=='Pending approval'||String(row.levels[row.step]?.userid)!==String(actorid)||String(row.employeeid)===String(actorid))throw Error('This case is not assigned to your current approval level');
 if(!['Approved','Rejected'].includes(decision))throw Error('Select Approve or Reject');
 if(decision==='Rejected')return {status:'Rejected',currentreviewerid:'',currentreviewer:''};
 if(row.step+1===row.levels.length)return {status:'Approved',approvedat:new Date(),currentreviewerid:'',currentreviewer:''};
 const step=row.step+1;return {status:'Pending approval',step,currentreviewerid:row.levels[step].userid,currentreviewer:row.levels[step].email};
}
const ready=row=>row.kind==='NoDues'&&row.status==='Approved'&&row.levels?.length>0&&row.levels.every((l,i)=>row.history?.some(h=>h.attempt===row.attempt&&h.event==='Reviewed'&&h.decision==='Approved'&&h.level===i+1&&String(h.actorid)===String(l.userid)));
module.exports={kinds,text,escaped,profile,fields,userFields,filters,date,range,documents,content,comment,matches,route,approve,ready};

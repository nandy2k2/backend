const crypto=require('node:crypto');
const text=value=>String(value??'').trim();
const context=a=>({academicyear:a.academicyear,regulation:a.regulation,programcode:a.programcode});
const identity=r=>JSON.stringify([r.semester,r.coursecode,r.regno].map(text));
const courseKey=r=>JSON.stringify([r.semester,r.coursecode,r.coursetype||r.papertype||r.componenttype].map(text));
const distinct=(rows,field)=>new Set(rows.map(r=>text(r[field])).filter(Boolean)).size;
function exams(a,sources){
  const map=new Map();
  for(const kind of ['courses','roll','forms','marks'])for(const row of sources[kind]||[]){if(!text(row.examcode))continue;map.set(row.examcode,{examcode:row.examcode,exam:row.exam||row.examcode});}
  for(const row of sources.exams||[]){if(map.has(row.examcode)||text(row.programcode)===text(a.programcode)&&(!text(row.regulation)||row.regulation===a.regulation))map.set(row.examcode,{examcode:row.examcode,exam:row.examname,type:row.type});}
  return [...map.values()].sort((x,y)=>x.exam.localeCompare(y.exam));
}
function overview(source){
  const rows=source.roll||[],courses=source.courses||[],marks=source.marks||[],forms=source.forms||[],scheduled=courses.filter(r=>text(r.examdate)&&text(r.examslot));
  const payments={Paid:0,Waived:0,'Partially Paid':0,Unpaid:0,Unlinked:0};for(const row of rows){const status=Object.keys(payments).find(k=>k.toLowerCase()===text(row.paymentstatus).toLowerCase())||'Unlinked';payments[status]++;}
  const configured=new Set((source.fees||[]).filter(r=>/^active$/i.test(text(r.status))).map(r=>JSON.stringify([text(r.semester),text(r.coursecode)])));
  const missing=new Set(courses.filter(r=>!configured.has(JSON.stringify([text(r.semester),text(r.coursecode)]))).map(r=>JSON.stringify([text(r.semester),text(r.coursecode)])));
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  return {students:distinct(rows,'regno'),rollentries:rows.length,forms:forms.length,submitted:forms.filter(r=>r.status==='Submitted').length,drafts:forms.filter(r=>r.status==='Draft').length,courses:courses.length,distinctcourses:new Set(courses.map(courseKey)).size,timetable:scheduled.length,unscheduled:courses.length-scheduled.length,fees:(source.fees||[]).filter(r=>/^active$/i.test(text(r.status))).length,missingfees:missing.size,payments,fines:(source.fines||[]).length,currentfines:(source.fines||[]).filter(r=>r.startdate<=today&&r.enddate>=today).length,marks:marks.length,markstudents:distinct(marks,'regno'),markcourses:new Set(marks.map(r=>JSON.stringify([r.semester,r.coursecode]))).size,pass:marks.filter(r=>r.status==='Pass').length,fail:marks.filter(r=>r.status==='Fail').length,components:(source.components||[]).length,barcodes:rows.filter(r=>text(r.shortbarcode)).length};
}
const componentKey=r=>JSON.stringify([r.semester,r.coursecode,r.regno,r.componenttype,r.assessmentgroup,r.assessmentcomponent].map(text));
function interim(rows,allocations=[]){
  const groups=new Map();
  for(const row of rows){const key=identity(row);if(!groups.has(key))groups.set(key,{key,base:row,rows:[],issues:[]});groups.get(key).rows.push(row);}
  for(const allocation of allocations){const group=groups.get(identity(allocation));if(group&&!group.rows.some(r=>componentKey(r)===componentKey(allocation)))group.issues.push(`Missing marks: ${allocation.assessmentcomponent}`);}
  return [...groups.values()].map(group=>{
    const totals={Theory:{max:0,obtained:0},Practical:{max:0,obtained:0},Viva:{max:0,obtained:0}};const seen=new Set();
    for(const row of group.rows){
      if(row.approvalstatus!=='Approved')group.issues.push(`${row.assessmentcomponent}: marks not approved`);
      const type=Object.keys(totals).find(k=>k.toLowerCase()===text(row.componenttype).toLowerCase());
      if(!type){group.issues.push('Unknown component type');continue;}
      const max=Number(row.maxmarks),obtained=Number(row.marksobtained);
      if(row.maxmarks==null||row.marksobtained==null||!Number.isFinite(max)||!Number.isFinite(obtained)||max<=0||obtained<0||obtained>max){group.issues.push(`${row.assessmentcomponent}: invalid or missing marks`);continue;}
      const key=componentKey(row);if(seen.has(key))group.issues.push('Duplicate assessment component');seen.add(key);
      totals[type].max+=max;totals[type].obtained+=row.attendance==='Absent'?0:obtained;
    }
    if(totals.Viva.max)group.issues.push('Viva components cannot be transferred into the regular marks model');
    for(const field of ['semester','coursecode','regno'])if(!text(group.base[field]))group.issues.push(`Missing ${field}`);
    const fingerprint=crypto.createHash('sha256').update(JSON.stringify([group.rows.map(r=>[String(r._id),r.updatedAt,r.approvalstatus,r.componenttype,r.assessmentcomponent,r.maxmarks,r.marksobtained,r.attendance]).sort((a,b)=>a[0].localeCompare(b[0])),group.issues])).digest('hex');
    return {_id:group.key,key:group.key,fingerprint,student:group.base.student,regno:group.base.regno,semester:group.base.semester,course:group.base.course,coursecode:group.base.coursecode,credit:Math.max(...group.rows.map(r=>Number(r.credits)||0)),components:group.rows.length,theorymarks:totals.Theory.max,theoryobtained:totals.Theory.obtained,practicaltotal:totals.Practical.max,practicalmarks:totals.Practical.obtained,total:totals.Theory.max+totals.Practical.max,obtained:totals.Theory.obtained+totals.Practical.obtained,ready:!group.issues.length,issues:[...new Set(group.issues)],base:group.base};
  });
}
// Dashboard 2: group active assignments by program, then academic year, with exam counts by type.
function programs(years){
  const map=new Map();
  for(const {a,exams:list} of years){
    const code=text(a.programcode);if(!map.has(code))map.set(code,{programcode:code,program:a.program||code,exams:0,bytype:{},regulations:new Set(),years:[]});
    const program=map.get(code),bytype={};for(const exam of list){const type=text(exam.type)||'Regular';bytype[type]=(bytype[type]||0)+1;program.bytype[type]=(program.bytype[type]||0)+1;}
    program.exams+=list.length;program.regulations.add(text(a.regulation));
    program.years.push({assignmentid:String(a._id),academicyear:a.academicyear,regulation:a.regulation,exams:list.length,bytype});
  }
  return [...map.values()].map(p=>({...p,regulations:[...p.regulations].filter(Boolean)})).sort((x,y)=>x.program.localeCompare(y.program));
}
// Dashboard 2: one row per student from examroll rows.
function students(rows){
  const map=new Map();
  for(const r of rows){const key=text(r.regno);if(!key)continue;if(!map.has(key))map.set(key,{_id:key,student:r.student,regno:key,semester:r.semester,email:r.email,phone:r.phone,courses:0,paid:0,unpaid:0,barcodes:0});const s=map.get(key);s.courses++;if(/^(paid|waived)$/i.test(text(r.paymentstatus)))s.paid++;else s.unpaid++;if(text(r.shortbarcode))s.barcodes++;}
  return [...map.values()].sort((x,y)=>x.regno.localeCompare(y.regno));
}
module.exports={text,context,identity,exams,overview,interim,programs,students};

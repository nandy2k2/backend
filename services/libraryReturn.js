const crypto=require('crypto');
const day=value=>{const d=new Date(value);if(!value||!Number.isFinite(d.getTime()))throw Error('Enter a valid return date');return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);};
function returnDate(value){const label=value?String(value):day(new Date());if(!/^\d{4}-\d{2}-\d{2}$/.test(label)||new Date(label+'T00:00:00Z').toISOString().slice(0,10)!==label)throw Error('Enter a valid return date');return {label,date:new Date(label+'T00:00:00+05:30')};}
const positive=value=>Math.max(0,Number.isFinite(Number(value))?Number(value):0);
function calculate(issue,rule,date){
 const due=issue.duedate?day(issue.duedate):null,lateDays=due?Math.max(0,Math.round((Date.parse(date.label)-Date.parse(due))/86400000)):0;
 const grace=Math.floor(positive(rule?.graceperioddays)),rate=positive(rule?.fineperday),cap=positive(rule?.maxfine),billableDays=Math.max(0,lateDays-grace);
 const fine=Math.round((cap>0?Math.min(cap,billableDays*rate):billableDays*rate)*100)/100;
 const quote=crypto.createHash('sha256').update(JSON.stringify([String(issue._id),issue.colid,issue.status,issue.updatedAt,issue.duedate,issue.category,date.label,rule?String(rule._id):null,rate,grace,cap,fine])).digest('hex');
 return {id:String(issue._id),accessionno:issue.accessionno,title:issue.title,student:issue.student,regno:issue.regno,returndate:date.label,duedate:due,latedays:lateDays,billabledays:billableDays,fineperday:rate,graceperioddays:grace,maxfine:cap,fineamount:fine,rulefound:!!rule,quote};
}
function ledger(issue,profile,fine,date,actor){
 return {name:issue.student||profile.name,user:issue.email||profile.email||actor||issue.regno,colid:issue.colid,student:issue.student||profile.name,regno:issue.regno,
  feegroup:'Library Fine',feecategory:'Library Fine',feeitem:'Library fine - '+issue.accessionno,feeid:'LIBRARY-FINE-'+issue._id,
  amount:fine,paid:0,concession:0,balance:fine,academicyear:issue.academicyear||profile.academicyear||'NA',
  program:issue.program||profile.program,programcode:issue.programcode||profile.programcode,semester:issue.semester||profile.semester,institution:profile.institution,
  classdate:date.date,duedate:date.date,status:'Active',comments:'Late return for '+issue.title+'; recorded by '+actor};
}
module.exports={day,returnDate,calculate,ledger};

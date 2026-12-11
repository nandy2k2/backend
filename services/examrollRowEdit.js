const fields=[
 ['academicyear','Academic year','exam'],['regulation','Regulation','regulation'],['exam','Exam','exam'],['examcode','Exam code','exam'],
 ['program','Program','program'],['programcode','Program code','program'],['semester','Semester','semester'],['type','Type'],['papertype','Paper type'],['coursetype','Course type'],['subjecttype','Subject type'],['subject','Subject','course'],['course','Course','course'],['coursecode','Course code','course'],['coursemastercode','Master course code','course'],
 ['student','Student'],['regno','Regno'],['email','Email'],['phone','Phone'],['section','Section'],['examsection','Exam section'],
 ['batch','Batch'],['examdate','Exam date'],['examslot','Exam slot'],['campus','Campus'],['building','Building'],['blockno','Block no'],['examroom','Exam room'],['seatno','Seat no'],['examseatno','Unique exam seat ID'],['shortbarcode','Short barcode'],
 ['applied','Applied'],['admitcardeligible','Admit eligible'],['attended','Attended'],['attendance','Attendance eligibility'],['fees','Fees eligibility'],['disciplinary','Disciplinary eligibility'],['atkt','ATKT'],['noofbacklogs','No. of backlogs'],['remarks','Remarks']
].map(([key,label,source])=>({key,label,source}));
const enums={type:['Major','Minor','IDC','MDC','AEC','SEC','VAC'],papertype:['Theory','Practical','Lab','Viva'],coursetype:['Theory','Practical','Lab','Viva'],subjecttype:['Theory','Practical','Lab','Viva'],applied:['Yes','No'],admitcardeligible:['Yes','No'],attended:['Yes','No'],attendance:['Yes','No'],fees:['Yes','No'],disciplinary:['Yes','No'],atkt:['Yes','No']};
for(const f of fields){if(enums[f.key])f.options=enums[f.key];if(f.key==='examdate')f.inputType='date';if(f.key==='noofbacklogs')f.inputType='number';}
function patch(body){
 const changes=body.changes,expected=body.expected;
 if(!changes||typeof changes!=='object'||Array.isArray(changes)||!Object.keys(changes).length)throw Error('Change at least one field');
 if(!expected||typeof expected!=='object'||Array.isArray(expected))throw Error('Reload the record before saving');
 const values={},previous={};
 for(const key of Object.keys(changes)){
  if(!fields.some(f=>f.key===key)||!Object.hasOwn(expected,key))throw Error('Invalid field or missing original value: '+key);
  const value=changes[key],old=expected[key];
  if(value!==null&&!['string','number'].includes(typeof value)||old!==null&&!['string','number'].includes(typeof old))throw Error('Invalid value for '+key);
  if(key==='noofbacklogs'){if(value===''||value===null||!Number.isInteger(Number(value))||Number(value)<0)throw Error('Backlogs must be a non-negative whole number');values[key]=Number(value);}
  else {if(value!==null&&String(value).length>10000)throw Error('Value is too long for '+key);values[key]=value===null?'':String(value).trim();}
  previous[key]=old;
 }
 return {values,previous};
}
module.exports={fields,patch};

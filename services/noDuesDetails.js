const logic=require('./noDues');
module.exports=async function details(application,stage){
 const {colid,regno,studentid,email}=application,scope={colid,regno};
 if(stage==='fees'){
  const rows=await require('../Models/ledgerstud').find(scope).select('academicyear admissionyear program programcode semester feecategory feegroup feeitem amount paid concession balance duedate paiddate status feeid feetransferretired').sort({academicyear:1,semester:1,duedate:1}).lean();
  return {rows,summary:logic.feeSummary(rows)};
 }
 if(stage==='library'){
  const rows=await require('../Models/libraryissueds').find(scope).select('libraryid libraryname accessionno title category issuedate duedate returndate status fineamount ledgerid').sort({issuedate:-1}).lean();
  return {rows,summary:logic.librarySummary(rows)};
 }
 if(stage==='hostel'){
  const options=[{studentid},...(regno?[{regno}]:[]),...(email?[{studentemail:email}]:[])];
  const rows=await require('../Models/hostelbedassignmentmapds').find({colid,$or:options}).select('buildingname hosteltype block floor roomno roomtype bedno status createdAt updatedAt').sort({createdAt:-1}).lean();
  return {rows,summary:{assignments:rows.length,active:rows.filter(r=>/^Active$/i.test(r.status||'')).length}};
 }
 if(stage==='hod'){
  const [student,enrollments,disciplinary,original,integrated,nep]=await Promise.all([
   require('../Models/user').findOne({_id:studentid,colid}).select('name email regno academicyear admissionyear institution department program programcode regulation semester section rollno').lean(),
   require('../Models/nepclassenrollmentds').find(scope).select('academicyear regulation program programcode semester course coursecode type status section').sort({academicyear:1,semester:1}).lean(),
   require('../Models/disciplinaryactionds').find(scope).select('academicyear semester actiondate severity description actiontaken actiontakendate status').sort({actiondate:-1}).lean(),
   require('../Models/attendance').find(scope).select('year course coursecode classid classdate semester section status').lean(),
   require('../Models/attendancenew').find(scope).select('year course coursecode classid classdate semester section att').lean(),
   require('../Models/neplmsattendanceds').find({colid,$or:[{studentid},{regno}]}).select('academicyear course coursecode classid classdate semester section attendance').lean()
  ]);
  const attendance=[...original.map(r=>({...r,source:'Integrated LMS',attendance:r.status})),...integrated.map(r=>({...r,source:'Attendance New',attendance:r.att})),...nep.map(r=>({...r,source:'NEP LMS'}))];
  return {student,enrollments,disciplinary,attendance,attendanceSummary:logic.attendanceSummary(attendance),summary:{attendanceRecords:attendance.length,courses:enrollments.length,disciplinary:disciplinary.length,openDisciplinary:disciplinary.filter(r=>!/^Closed$/i.test(r.status||'')).length}};
 }
 return {summary:{}};
};

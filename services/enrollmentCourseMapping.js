const Course=require('../Models/regulationcoursemapds');
const Timetable=require('../Models/neplmstimetableds');
const Group=require('../Models/neplmsenrollmentgroupds');
const text=value=>String(value??'').trim();
const invalid=message=>Object.assign(new Error(message),{status:400});
async function mapEnrollmentCourse(payload){
 if(!payload.enrollmentgroupid)return payload;
 if(!text(payload.coursecode))throw invalid('Select a course for the enrollment timetable');
 const group=await Group.findOne({_id:payload.enrollmentgroupid,colid:Number(payload.colid)}).lean();
 if(!group)throw invalid('Enrollment group was not found in this institution');
 const query={colid:Number(payload.colid),academicyear:text(group.academicyear||payload.academicyear),coursecode:text(payload.coursecode)};
 if(payload.coursemapid)query._id=payload.coursemapid;
 for(const field of ['regulation','programcode','semester'])if(text(field==='regulation'?(group.regulation||payload[field]):payload[field]))query[field]=text(field==='regulation'?(group.regulation||payload[field]):payload[field]);
 const rows=await Course.find(query).select('academicyear regulation program programcode semester course coursecode').limit(2).lean();
 if(rows.length!==1)throw invalid(rows.length?'Course code matches multiple course mappings. Select its program and semester.':'Course is not available in Regulation Course Map for this academic year and regulation');
 return {...payload,coursemapid:rows[0]._id,enrollmentgroup:group.groupname,...Object.fromEntries(['academicyear','regulation','program','programcode','semester','course','coursecode'].map(f=>[f,text(rows[0][f])]))};
}
async function enrollmentClass(colid,input){
 if(!input._id&&!input.classid)throw invalid('Class is required');
 const row=await Timetable.findOne({_id:input._id||input.classid,colid:Number(colid)}).lean();
 if(!row||!row.enrollmentgroupid)throw invalid('Enrollment timetable class was not found');
 if(!text(row.coursecode))throw invalid('Assign a course to this enrollment timetable class before taking attendance');
 return {...input,...row};
}
module.exports={mapEnrollmentCourse,enrollmentClass};

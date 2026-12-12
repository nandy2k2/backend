const text=v=>typeof v==='string'?v.trim():'';
function list(v,label){if(!Array.isArray(v)||!v.length||v.length>200||v.some(x=>!text(x)||text(x).length>200))throw Error('Select '+label);return [...new Set(v.map(text))];}
function date(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)throw Error('Select a valid due date');
 return new Date(value+'T00:00:00+05:30');
}
function scope(colid,row){return {colid,academicyear:row.academicyear,programcode:row.programcode,semester:row.semester};}
function payload(body){const academicyear=text(body.academicyear);if(!academicyear||academicyear.length>100)throw Error('Select academic year');const programs=list(body.programs,'one or more programs'),semesters=list(body.semesters,'one or more semesters');if(programs.length*semesters.length>2000)throw Error('Select at most 2000 program/semester combinations');return {academicyear,programs,semesters,duedate:date(body.duedate)};}
module.exports={text,date,scope,payload};

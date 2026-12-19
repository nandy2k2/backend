const mongoose=require('mongoose');
const definitions={
  courses:{course:true,fields:{examdate:'date',examslot:'text',batch:'text',fees:'number'}},
  timetable:{course:true,fields:{examdate:'date',examslot:'text',batch:'text',fees:'number'}},
  roll:{course:true,student:true,fields:{examsection:'text',batch:'text',remarks:'text'}},
  fees:{course:true,fields:{regularfee:'number',supplementaryfee:'number',appealfee:'number',status:['Active','Inactive']}},
  fines:{fields:{startdate:'date',enddate:'date',amount:'number',finetype:['flat','per day'],coursetype:['flat','per course']}},
  marks:{roll:true,fields:{theorymarks:'number',theoryobtained:'number',practicaltotal:'number',practicalmarks:'number',credit:'number',attempt:'number'}},
  components:{roll:true,fields:{componenttype:['Theory','Practical','Viva'],scoretype:['Internal','External'],assessmentgroup:'text',assessmentcomponent:'text',maxmarks:'number',rawmarks:'number',marksobtained:'number',credits:'number',attendance:['Present','Absent']}}
};
const get=kind=>{if(!Object.hasOwn(definitions,kind))throw Error('Invalid entry section');return definitions[kind];};
const pick=(source,fields)=>Object.fromEntries(fields.filter(key=>source[key]!==undefined).map(key=>[key,source[key]]));
function values(kind,draft={}){
  const result={};for(const [field,type]of Object.entries(get(kind).fields)){
    const value=draft[field];if(value===undefined||value==='')continue;
    if(type==='number'){if(!Number.isFinite(Number(value))||Number(value)<0)throw Error(`${field} must be a non-negative number`);result[field]=Number(value);}
    else {if(typeof value!=='string'||value.length>4000)throw Error(`Invalid ${field}`);if(Array.isArray(type)&&!type.includes(value))throw Error(`Invalid ${field}`);if(type==='date'&&(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))))throw Error(`Invalid ${field}`);result[field]=value.trim();}
  }
  if(kind==='fines'&&(!result.startdate||!result.enddate||result.enddate<result.startdate||result.amount===undefined))throw Error('Enter a valid date range and fine amount');
  if(kind==='timetable'&&(!result.examdate||!result.examslot))throw Error('Enter the exam date and time slot');
  if(kind==='marks'){if(!Number.isInteger(result.attempt??1)||(result.attempt??1)<1)throw Error('Attempt must be a positive integer');for(const [obtained,max]of [['theoryobtained','theorymarks'],['practicalmarks','practicaltotal']])if((result[obtained]||0)>(result[max]||0))throw Error(`${obtained} cannot exceed the maximum marks`);}
  if(kind==='components'&&((result.marksobtained||0)>(result.maxmarks||0)))throw Error('Marks obtained cannot exceed maximum marks');
  return result;
}
const id=value=>{if(typeof value!=='string'||!mongoose.isValidObjectId(value))throw Error('Select a valid record');return value;};
module.exports={get,pick,values,id};

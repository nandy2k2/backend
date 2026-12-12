const domains=['Self','Peer','Manager','Reportee','Students'];
const text=v=>typeof v==='string'?v.trim():'';
function sections(input){
 if(!Array.isArray(input)||!input.length||input.length>20)throw Error('Add 1 to 20 sections');
 if(input.reduce((n,s)=>n+(Array.isArray(s.questions)?s.questions.length:0),0)>200)throw Error('Maximum 200 questions per stakeholder');
 return input.map((s,i)=>{
  if(!text(s.title)||!Array.isArray(s.questions)||!s.questions.length||s.questions.length>50)throw Error('Each section needs a title and 1 to 50 questions');
  return {id:String(i),title:text(s.title).slice(0,200),questions:s.questions.map((q,j)=>{if(!text(q.question))throw Error('Enter every question');return {id:`${i}:${j}`,question:text(q.question).slice(0,3000)};})};
 });
}
function answers(questionnaire,input){
 const qs=questionnaire.flatMap(s=>s.questions.map(q=>({...q,section:s.title})));
 if(!input||Object.keys(input).length!==qs.length)throw Error('Rate every question from 1 to 5');
 return qs.map(q=>{const score=input[q.id];if(!Number.isInteger(score)||score<1||score>5)throw Error('Rate every question from 1 to 5');return {questionid:q.id,question:q.question,section:q.section,score};});
}
function summarize(users,responses){
 return users.map(u=>{
  const cells=Object.fromEntries(domains.map(d=>{const rows=responses.filter(r=>String(r.targetid)===String(u._id)&&r.domain===d);return [d,{count:rows.length,average:rows.length?rows.reduce((n,r)=>n+r.average,0)/rows.length:null}];}));
  const available=Object.values(cells).filter(c=>c.count);
  return {...u,id:String(u._id),domains:cells,responses:available.reduce((n,c)=>n+c.count,0),overall:available.length?available.reduce((n,c)=>n+c.average,0)/available.length:null,coverage:available.length};
 });
}
const courseKey=c=>JSON.stringify(['regulation','programcode','semester','coursecode'].map(k=>String(c[k]||'')));
function studentCourses(courses,enrolled,actor){
 return courses.filter(c=>c.deliverytype==='Elective'?enrolled.some(e=>courseKey(e)===courseKey(c)):c.programcode===actor.programcode&&c.regulation===actor.regulation);
}
module.exports={domains,text,sections,answers,summarize,courseKey,studentCourses};

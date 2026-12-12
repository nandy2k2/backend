const text=v=>typeof v==='string'?v.trim():'';
const types=['Text','Description','Rating','Number','Yes/No','Date'];
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const today=(now=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
function windowDates(start,end){if(!date(start)||!date(end)||start>end)throw Error('Select valid start and end dates');}
function open(config,now){const d=today(now);if(!config?.startdate||!config?.enddate)throw Error('Self appraisal dates are not activated. Please inform HR.');if(d<config.startdate||d>config.enddate)throw Error(`Self appraisal is closed or not available. Allowed dates: ${config.startdate} to ${config.enddate}`);}
const points=(value,max)=>{if(!['string','number'].includes(typeof value)||String(value).trim()===''||!Number.isFinite(Number(value))||Number(value)<0||Number(value)>max)throw Error(`Scores must be between 0 and ${max}`);return Number(value);};
function sections(input){
 if(!Array.isArray(input)||!input.length||input.length>20)throw Error('Add 1 to 20 sections');
 if(input.reduce((n,s)=>n+(s?.questions?.length||0),0)>200)throw Error('Use at most 200 questions');
 return input.map((s,i)=>{if(!text(s.title)||!Array.isArray(s.questions)||!s.questions.length||s.questions.length>50)throw Error('Each section needs a title and questions');return {id:String(i),title:text(s.title).slice(0,200),questions:s.questions.map((q,j)=>{if(!text(q.question)||!types.includes(q.type))throw Error('Enter each question and its type');const maxscore=q.type==='Rating'?5:points(q.maxscore,1000);if(!maxscore)throw Error('Maximum score must be positive');return {id:`${i}:${j}`,question:text(q.question).slice(0,4000),type:q.type,maxscore,required:q.required!==false};})};});
}
function documents(value){if(!Array.isArray(value)||value.length>20)throw Error('Add up to 20 documents per question');return value.map(d=>{if(!text(d.url)||text(d.url).length>2000)throw Error('Enter a valid document link');const u=new URL(d.url);if(!['https:','http:'].includes(u.protocol))throw Error('Use HTTP or HTTPS document links');return {name:text(d.name).slice(0,200)||'Document',url:u.href};});}
const questions=sections=>sections.flatMap(s=>s.questions);
function answers(sections,input,submit){
 if(!Array.isArray(input))throw Error('Enter appraisal responses');const qs=questions(sections),map=new Map();
 for(const a of input){if(!qs.some(q=>q.id===a.questionid)||map.has(a.questionid))throw Error('Invalid or duplicate question');map.set(a.questionid,a);}
 return qs.map(q=>{const a=map.get(q.id)||{},value=a.value??'',has=value!==''&&value!==null;
  if(typeof value!=='string'&&typeof value!=='number')throw Error('Enter a valid response');
  if(String(value).length>20000)throw Error('Response is too long');
  if(submit&&q.required&&!has)throw Error('Answer every required question');
  if(has&&q.type==='Number'&&!Number.isFinite(Number(value)))throw Error('Enter a valid numeric response');
  if(has&&q.type==='Rating'&&(!Number.isInteger(Number(value))||Number(value)<1||Number(value)>5))throw Error('Ratings must be 1 to 5');
  if(has&&q.type==='Yes/No'&&!['Yes','No'].includes(value))throw Error('Select Yes or No');
  if(has&&q.type==='Date'&&!date(value))throw Error('Enter a valid response date');
  const selfscore=q.type==='Rating'&&has?Number(value):(a.selfscore===''||a.selfscore==null?null:points(a.selfscore,q.maxscore));
  if(submit&&selfscore==null)throw Error('Enter a self score for every question');
  return {questionid:q.id,value:has&&['Number','Rating'].includes(q.type)?Number(value):value,selfscore,documents:documents(a.documents||[])};
 });
}
function evaluation(sections,input){
 const qs=questions(sections);if(!Array.isArray(input)||input.length!==qs.length||new Set(input.map(q=>q.questionid)).size!==qs.length)throw Error('Review every question');
 return qs.map(q=>{const a=input.find(a=>a.questionid===q.id);if(!a)throw Error('Review every question');return {questionid:q.id,score:points(a.score,q.maxscore),comments:text(a.comments).slice(0,10000),documents:documents(a.documents||[])};});
}
const round=v=>Math.round((v+Number.EPSILON)*100)/100;
function percentage(v){if(!['string','number'].includes(typeof v)||String(v).trim()===''||!Number.isFinite(Number(v))||Number(v)<=0||Number(v)>1000)throw Error('Increment percentage must be greater than 0 and at most 1000');return Number(v);}
function increase(rows,pct){pct=percentage(pct);if(!rows.length)throw Error('No active salary components found');return rows.map(r=>{if(!r.component||!Number.isFinite(Number(r.amount)))throw Error('Correct invalid salary components before applying an increment');const before=Number(r.amount),after=round(before*(1+pct/100));return {sourceid:String(r._id),component:r.component,type:r.type||'',structure:r.structure||'',structureid:r.structureid||'',before,after,increase:round(after-before)};});}
function baselineMatches(current,components){return current.length===components.length&&components.every(c=>current.some(r=>String(r._id)===c.sourceid&&Number(r.amount)===c.before&&r.component===c.component&&(r.type||'')===c.type&&(r.structure||'')===c.structure&&(r.structureid||'')===c.structureid));}
module.exports={text,types,date,today,windowDates,open,sections,documents,questions,answers,evaluation,points,percentage,increase,baselineMatches,round};

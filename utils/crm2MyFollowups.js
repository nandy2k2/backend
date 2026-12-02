const {followupRanges}=require('./crm2FollowupDays');
const labels={today:'Today',tomorrow:'Tomorrow',dayAfter:'Day after tomorrow'};
const dateFormat=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'});
const within=(date,range)=>date!=null&&Number.isFinite(+new Date(date))&&+new Date(date)>=+range.$gte&&+new Date(date)<+range.$lt;
function buildDays(leads,tasks,now=new Date()){
  const byLead=new Map();
  for(const task of tasks){if(!['Open','Pending'].includes(task.status))continue;const id=String(task.leadid);if(!byLead.has(id))byLead.set(id,[]);byLead.get(id).push(task);}
  return Object.entries(followupRanges(now)).map(([key,range])=>{
    const rows=[];
    for(const lead of leads){
      const dueTasks=(byLead.get(String(lead._id))||[]).filter(task=>Number(task.colid)===Number(lead.colid)&&within(task.duedate,range));
      const leadDue=within(lead.followupdate,range);
      if(!leadDue&&!dueTasks.length)continue;
      const reasons=[...(leadDue?[{kind:'Lead follow-up',date:lead.followupdate}]:[]),...dueTasks.map(task=>({kind:'Task',date:task.duedate,task:task.task,status:task.status,id:task._id}))];
      const dueat=new Date(Math.min(...reasons.map(row=>+new Date(row.date))));
      rows.push({...lead,dueat,reasons});
    }
    rows.sort((a,b)=>+a.dueat-+b.dueat||String(a.name||'').localeCompare(String(b.name||'')));
    return {key,label:labels[key],date:dateFormat.format(range.$gte),count:rows.length,rows};
  });
}
module.exports={buildDays,within};

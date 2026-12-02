const {availability}=require('../utils/purchase2PrAvailability');
const text=value=>typeof value==='string'?value.trim():'';
const email=value=>text(value).toLowerCase();
const closed=new Set(['rejected','reject','cancelled','canceled','closed','completed']);
const groupBy=(rows,field)=>{const map=new Map();for(const row of rows){const key=text(row[field]);if(!map.has(key))map.set(key,[]);map.get(key).push(row);}return map;};
const amount=row=>{const value=Number(row.actualAmount??row.grandtotal??row.total??row.netprice??row.totalamount??row.amount??row.price??0);return Number.isFinite(value)?value:0;};
function nearDeadlineEnd(now){
  const date=new Date(+now+19800000);date.setUTCDate(date.getUTCDate()+2);date.setUTCHours(23,59,59,999);return new Date(+date-19800000);
}
function buildDashboard({prs,assignments,pos,prItems,poItems,users},selected='',now=new Date()){
  const usersByEmail=new Map(users.map(user=>[email(user.email),user])),usersById=new Map(users.map(user=>[String(user._id),user]));
  const options=new Map();
  for(const user of users){const key=email(user.email);if(key)options.set(key,{email:key,name:text(user.name)||key});}
  const owner=(address,name)=>{
    const normalized=email(address),person=usersByEmail.get(normalized)||usersById.get(text(name));
    const key=normalized||email(person?.email)||'__unassigned';
    const label=text(person?.name)||(!/^[a-f\d]{24}$/i.test(text(name))?text(name):'')||(key==='__unassigned'?'Unassigned':key);
    if(key!=='__unassigned')options.set(key,{email:key,name:label});
    return {executiveemail:key,executivename:key==='__unassigned'?'Unassigned':label};
  };
  const latest=new Map();
  for(const row of assignments){const previous=latest.get(row.prnumber);if(!previous||+new Date(row.assigneddate||row.createdAt||0)>=+new Date(previous.assigneddate||previous.createdAt||0))latest.set(row.prnumber,row);owner(row.assignedtoemail,row.assignedto);}
  for(const po of pos)owner(po.creatorEmail||po.user,po.creatorName||po.name);
  const prLines=groupBy(prItems,'prnumber'),poLines=groupBy(poItems,'poid'),poHeaders=groupBy(pos,'prnumber');
  const pendingPr=[];
  for(const pr of prs){
    const executive=owner(latest.get(pr.prnumber)?.assignedtoemail||pr.assignedtoemail,latest.get(pr.prnumber)?.assignedto||pr.assignedto);
    if(['status','prstatus','reqstatus'].some(field=>closed.has(text(pr[field]).toLowerCase())))continue;
    const headers=poHeaders.get(pr.prnumber)||[],lines=prLines.get(pr.prnumber)||[];
    const state=availability(lines,headers.flatMap(header=>poLines.get(header.poid)||[]),headers);
    if(state.complete)continue;
    const assignment=latest.get(pr.prnumber)||{};
    pendingPr.push({_id:String(pr._id),prnumber:pr.prnumber,category:pr.category,status:pr.status,departmentname:pr.departmentname,storename:pr.storename,priority:pr.priority,requestedby:pr.requestedby,requestdate:pr.requestdate||pr.createdAt,amount:amount(pr),...executive,assigneddate:assignment.assigneddate,deadline:assignment.deadline||pr.deadline||null,assignmentstatus:assignment.status||'Unassigned',remainingquantity:state.remaining.reduce((sum,line)=>sum+line.remainingquantity,0),orderedquantity:state.ordered});
  }
  const pendingPo=pos.filter(po=>![po.postatus,po.approvalStatus].some(status=>closed.has(text(status).toLowerCase())||text(status).toLowerCase()==='approved')&&!po.approvedtime).map(po=>({_id:String(po._id),poid:po.poid,prnumber:po.prnumber,vendor:po.vendor,storename:po.storename,status:po.postatus||'Draft',approvalStatus:po.approvalStatus,currentStep:po.currentStep,createdAt:po.createdAt,amount:amount(po),...owner(po.creatorEmail||po.user,po.creatorName||po.name)}));
  const chosen=email(selected),allowed=new Set([...options.keys(),'__unassigned']);
  if(chosen&&!allowed.has(chosen))throw Error('Select an executive from this institution');
  const select=rows=>chosen?rows.filter(row=>row.executiveemail===chosen):rows;
  const prRows=select(pendingPr),poRows=select(pendingPo),end=nearDeadlineEnd(now);
  const validDate=value=>value&&Number.isFinite(+new Date(value));
  const overdue=prRows.filter(row=>validDate(row.deadline)&&+new Date(row.deadline)<+now);
  const near=prRows.filter(row=>validDate(row.deadline)&&+new Date(row.deadline)>=+now&&+new Date(row.deadline)<=+end);
  const breakdown=new Map();
  for(const [metric,rows] of Object.entries({pendingPr:prRows,pendingPo:poRows,near,overdue}))for(const row of rows){
    if(!breakdown.has(row.executiveemail))breakdown.set(row.executiveemail,{email:row.executiveemail,name:row.executivename,pendingPr:0,pendingPo:0,near:0,overdue:0});
    breakdown.get(row.executiveemail)[metric]++;
  }
  return {summary:{pendingPr:prRows.length,pendingPo:poRows.length,near:near.length,overdue:overdue.length,pendingPrAmount:prRows.reduce((sum,row)=>sum+row.amount,0),pendingPoAmount:poRows.reduce((sum,row)=>sum+row.amount,0)},executives:[...options.values()].sort((a,b)=>a.name.localeCompare(b.name)),breakdown:[...breakdown.values()].sort((a,b)=>b.pendingPr-a.pendingPr||b.pendingPo-a.pendingPo||a.name.localeCompare(b.name)),rows:{pendingPr:prRows,pendingPo:poRows,near,overdue},selected:chosen,generatedAt:now,nearDeadlineEnd:end,timezone:'Asia/Kolkata'};
}
module.exports={buildDashboard,nearDeadlineEnd};

const number=value=>Number.isFinite(Number(value))?Number(value):0;
const money=value=>Math.round(number(value)*100)/100;
const text=value=>String(value ?? '').trim();
const fields=['academicyear','program','programcode','regulation','semester','section','student','regno','email','phone','institution','feegroup','feeitem','refundmode','refundrefno','createdname'];
const numeric=['paid','grossrefund','administrativecharges','netrefund'];
function cancelledStudentsReport(refunds,users,colid) {
  const groups=new Map(),profiles=new Map();
  const key=regno=>JSON.stringify([Number(colid),text(regno)]);
  for(const user of users) {
    if(Number(user.colid)!==Number(colid) || !text(user.regno))continue;
    if(!profiles.has(key(user.regno)))profiles.set(key(user.regno),user);
  }
  for(const refund of refunds) {
    if(Number(refund.colid)!==Number(colid) || !text(refund.regno))continue;
    const id=key(refund.regno);
    if(!groups.has(id))groups.set(id,[]);
    groups.get(id).push(refund);
  }
  for(const user of users)if(Number(user.colid)===Number(colid) && text(user.regno) && /^admission cancelled$/i.test(text(user.status1)) && !groups.has(key(user.regno)))groups.set(key(user.regno),[]);
  return [...groups].map(([id,items])=>{
    items.sort((a,b)=>new Date(b.createdAt || b.refunddate || 0)-new Date(a.createdAt || a.refunddate || 0));
    const latest=items[0] || {},user=profiles.get(id) || {},regno=text(latest.regno || user.regno);
    const row={id,colid:Number(colid),regno,student:text(latest.student || user.name),email:text(latest.email || user.email),phone:text(latest.phone || user.phone),institution:text(user.institution),cancelledat:latest.createdAt || latest.refunddate || null,refunddate:latest.refunddate || null,recordcount:items.length,tracking:items.length?'Cancellation records':'Cancelled flag; no refund record',paid:0,grossrefund:0,administrativecharges:0,netrefund:0};
    for(const field of ['academicyear','program','programcode','regulation','semester','section'])row[field]=text(latest[field] || user[field]);
    for(const field of ['feegroup','feeitem','refundmode','refundrefno','createdname'])row[field]=[...new Set(items.map(item=>text(item[field])).filter(Boolean))];
    row.items=items.map(item=>{
      const grossrefund=money(item.grossrefund || item.refunded),administrativecharges=money(item.administrativecharges);
      const netrefund=item.netrefund!=null?money(item.netrefund):Math.max(0,money(grossrefund-administrativecharges));
      const detail={...item,paid:money(item.paid),grossrefund,administrativecharges,netrefund};
      for(const field of numeric)row[field]=money(row[field]+detail[field]);
      return detail;
    });
    return row;
  }).sort((a,b)=>new Date(b.cancelledat || 0)-new Date(a.cancelledat || 0) || a.student.localeCompare(b.student));
}
function filterCancelledStudents(rows,{filters=[],from='',to=''}={}) {
  if(!Array.isArray(filters)||filters.length>50)throw Error('Invalid report filters');
  const date=value=>value?new Date(value):null;
  const start=date(from?`${from}T00:00:00+05:30`:''),end=date(to?`${to}T23:59:59.999+05:30`:'');
  if([start,end].some(d=>d&&!Number.isFinite(d.getTime())) || start&&end&&start>end)throw Error('Invalid cancellation date range');
  return rows.filter(row=>{
    const cancelled= row.cancelledat ? new Date(row.cancelledat) : null;
    if((start||end)&&(!cancelled||!Number.isFinite(cancelled.getTime())))return false;
    if(start&&cancelled<start)return false;
    if(end&&cancelled>end)return false;
    return filters.every(filter=>{
      if(!filter || ![...fields,...numeric].includes(filter.field))throw Error('Invalid filter field');
      const values=(Array.isArray(filter.values)?filter.values:[filter.value]).map(text).filter(Boolean);
      if(!values.length)return true;
      if(numeric.includes(filter.field)) {
        const expected=Number(values[0]);if(!Number.isFinite(expected))throw Error('Enter a valid amount');
        if(filter.operator==='gte')return row[filter.field]>=expected;
        if(filter.operator==='lte')return row[filter.field]<=expected;
        return row[filter.field]===expected;
      }
      const actual=(Array.isArray(row[filter.field])?row[filter.field]:[row[filter.field]]).map(v=>text(v).toLowerCase());
      return values.some(value=>actual.some(v=>filter.operator==='contains'?v.includes(value.toLowerCase()):v===value.toLowerCase()));
    });
  });
}
function reportOptions(rows){return Object.fromEntries(fields.map(field=>[field,[...new Set(rows.flatMap(row=>Array.isArray(row[field])?row[field]:[row[field]]).map(text).filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))]));}
module.exports={cancelledStudentsReport,filterCancelledStudents,reportOptions};

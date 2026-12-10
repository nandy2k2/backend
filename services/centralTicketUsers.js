const User=require('../Models/user');
const text=value=>String(value??'').trim();
const key=(colid,email)=>JSON.stringify([Number(colid),text(email).toLowerCase()]);
const fields=['name','email','phone','role','department','designation','regno','program','programcode','academicyear','semester','section'];
async function attachTicketUsers(rows){
 const pairs=[...new Map(rows.filter(r=>Number.isSafeInteger(Number(r.colid))&&Number(r.colid)>0&&text(r.raisedbyemail)).map(r=>[key(r.colid,r.raisedbyemail),r])).values()];
 const users=pairs.length?await User.find({$or:pairs.map(r=>({colid:Number(r.colid),email:new RegExp(`^${text(r.raisedbyemail).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}$`,'i')}))}).select(['colid',...fields].join(' ')).lean():[];
 const indexed=new Map();
 for(const u of users){const k=key(u.colid,u.email);indexed.set(k,[...(indexed.get(k)||[]),u]);}
 return rows.map(row=>{
  const matches=indexed.get(key(row.colid,row.raisedbyemail))||[],user=matches.length===1?matches[0]:null;
  const details=user?Object.fromEntries(fields.map(f=>[f,user[f]??''])):{name:row.raisedby||'',email:row.raisedbyemail||'',role:row.raisedbyrole||''};
  return {...row,ticketuser:{...details,found:!!user}};
 });
}
module.exports={attachTicketUsers};

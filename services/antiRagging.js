const hr=require('./hrManagement');
const version='Institutional-1';
const declaration=[
 'I understand that ragging, intimidation, harassment, humiliation, coercion and violence against any student are prohibited.',
 'I will not participate in, encourage, assist or conceal ragging, whether in person, online, on campus or in connection with institutional activities.',
 'I will respect the dignity, safety and equal treatment of all students and follow the institution\'s anti-ragging policy.',
 'I will promptly report concerns through the institution\'s designated reporting channels and cooperate honestly with a fair inquiry.',
 'I understand that reported concerns will be considered under the institution\'s applicable procedures. This declaration does not waive my right to a fair process.'
];
const profile=a=>({studentid:a._id,student:a.name,email:a.email,regno:a.regno||'',academicyear:a.academicyear||'',program:a.program||'',programcode:a.programcode||'',semester:String(a.semester||''),regulation:a.regulation||'',section:a.section||'',institution:a.institution||''});
const studentFields=['student','email','regno','institution','program','programcode','semester','regulation','section'];
const requestFields=[...studentFields,'status','actionstatus','title','location','workflowname','actionby','actionemail'];
const text=hr.text;
function filters(b,fields){const q=hr.filters(b,fields);for(const [field,path]of [['actionby','action.actor'],['actionemail','action.email']])if(q[field]){q[path]=q[field];delete q[field];}return q;}
function eligible(flow,a){return flow.active==='Yes'&&(!flow.academicyear||flow.academicyear===a.academicyear)&&(!flow.programcodes?.length||flow.programcodes.includes(a.programcode));}
function state(u){return u?.acceptedat?(u.signedform?.url?'Signed form uploaded':'Accepted - upload pending'):'Not accepted';}
function incident(b,submit){const title=text(b.title),description=text(b.description),location=text(b.location),persons=text(b.persons);if(!title||title.length>250||description.length>20000||location.length>500||persons.length>2000||(submit&&!description))throw Error('Enter a title and incident details within the allowed lengths');const incidentdate=hr.date(b.incidentdate);if(incidentdate.getTime()>Date.now()+300000)throw Error('Incident date cannot be in the future');return {title,description,location,persons,incidentdate,documents:hr.documents(b.documents)};}
function decision(row,actor,choice){return hr.approve({...row,employeeid:row.studentid},actor,choice);}
function action(row,a,b){if(row.status!=='Approved'||String(row.studentid)===String(a._id))throw Error('Only approved requests can receive action updates; you cannot act on your own request');const content=hr.comment(b,true),date=hr.date(b.actiondate);if(date.getTime()>Date.now()+300000)throw Error('Action date cannot be in the future');if(typeof b.close!=='boolean')throw Error('Select whether this action closes the request');return {action:{...content,date,recordedat:new Date(),actor:a.name,email:a.email},status:b.close?'Closed':'Approved',actionstatus:b.close?'Closed':'In progress'};}
module.exports={version,declaration,profile,text,studentFields,requestFields,filters,eligible,state,incident,decision,action,documents:hr.documents,range:hr.range,comment:hr.comment,route:hr.route};

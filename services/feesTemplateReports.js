const Fees=require('../Models/fees');
const Receipt=require('../Models/counterfee2transactionds');
const Online=require('../Models/studentonlinepaymentds');
const Gateway=require('../Models/icicipaymentds');
const Meta=require('../Models/counterFeeFormatds');
const User=require('../Models/user');
const Program=require('../Models/mprograms');
const Institution=require('../Models/academicmasterinstitutionds');
const Semester=require('../Models/semestermasterds');
const Book=require('../Models/feebook');
const scholarships=require('./integratedScholarshipReport');
const {fields:scholarshipColumns}=require('./adhocScholarshipReport');
const {legacyDetails}=require('./cancelReceiptFormatReport');
const text=value=>String(value??'').trim();
const money=value=>Math.round((Number(value)||0)*100)/100;
const join=values=>[...new Set(values.map(text).filter(Boolean))].join(', ');
const modes=['CASH','CHEQUE','GrayQuest','NET BANKING','ONLINE PAYMENT','PROPELLED','Transfer'];
const studentColumns={paiddate:'Collection Date',regno:'Enrollment No.',student:'Student Name',academicyear:'Academic Year',transactionid:'Receipt Text',totalpaid:'Receipt Amount',institution:'Institute Name',program:'Course Name',admissiontype:'Admission Type',semestername:'Semester Name',paymode:'Payment Type',chequenumber:'Cheque No.',chequedate:'Cheque Date',bankname:'Bank Name',bookmastername:'Bank Book',chequebranch:'BranchName',receiptstatus:'Receipt Status',collectedbyname:'Collection By',officecomments:'Remarks Office Use',receiptcomments:'Remarks Receipt'};
const structureColumns={admissionyear:'AdmissionYear',institutionalias:'InstituteAlias',institution:'InstituteName',program:'CourseName',programlevel:'ProgramLevelName',feeitem:'FeeDisplayText',admissiontype:'AdmissionTypeName',semesterselection:'SemesterSelection',sem1:'Sem-I',sem2:'Sem-II',sem3:'Sem-III',sem4:'Sem-IV',sem5:'Sem-V',sem6:'Sem-VI',sem7:'Sem-VII',sem8:'Sem-VIII',total:'Total'};
const common={programcode:'Program code',semester:'Semester code',admissionyear:'Admission year',regulation:'Regulation',feecategory:'Fee category',feeitem:'Fee item',feegroup:'Fee group',gender:'Gender',category:'Category',quota:'Quota'};
const definitions={
 'daily-student':{title:'Daily Fee Collection Student Wise Summary Report',path:'/daily-fee-collection-student-summary',columns:studentColumns,datefield:'paiddate',amountfield:'totalpaid',filters:{...studentColumns,...common,collectedby:'Collector email',source:'Payment source',originalmode:'Original payment mode'},note:'One row per receipt/transaction, including all its paid items. Only successful online payments are included; pending cheques and initiated/failed payments are excluded. Cancelled receipts are excluded by default and never contribute to net collection. Filters on fee-item details must match the same item. Student enrichment matches colid and regno only. Missing historical bank or admission details remain blank.'},
 'daily-user':{title:'Daily Fee Collection User Wise Summary Report',path:'/daily-fee-collection-user-summary',columns:{collectedbyname:'CollectedBy',...Object.fromEntries(modes.map(mode=>[mode,mode])),total:'Total'},datefield:'paiddate',amountfield:'total',filters:{...studentColumns,...common,collectedby:'Collector email',source:'Payment source',originalmode:'Original payment mode'},note:'Receipts matching the filters are grouped by collector identity and payment mode. Amounts are net of cancelled receipts. Online portal payments are grouped separately. NEFT/RTGS are NET BANKING; card/UPI/PG are ONLINE PAYMENT. Other stored modes receive their own columns, so no collection is omitted.'},
 'admission-scholarship':{title:'Admission Year Wise Scholarship Report',path:'/admission-year-wise-scholarship-report',columns:scholarshipColumns,datefield:'createdAt',amountfield:'scholarshipamount',filters:{...scholarships.filterFields,admissionyear:'Admission year'},note:'Admission-year view of both ad-hoc and Scholarship Master applications (including Confirm admission). Latest ad-hoc concession per ledger item and actual awarded master amounts are counted once. Percentage and name come from saved rules; older master awards fall back to the current Scholarship Master. Admission year comes from the linked ledger, then the student profile; missing values remain blank.'},
 'admission-structure':{title:'Admission Year Wise Fees Structure Report',path:'/admission-year-wise-fees-structure-report',columns:structureColumns,datefield:'classdate',amountfield:'total',filters:{...structureColumns,...common,academicyear:'Configuration academic year',Medium:'Medium',feebook:'Fee book',cashbook:'Cash book',refundable:'Refundable'},note:'Fee Configuration is the source, not student balances. Where configuration has no separate admission year, its academic year is used as the admission-year/cohort label. Semester rows are pivoted without combining different regulation, gender, category, quota, medium or book conditions. Non-semester fees remain in Total. Extra semesters beyond VIII are shown as additional columns. Date filters refer to configuration due date.'}
};
function mode(value){const v=text(value),upper=v.toUpperCase();if(upper==='CASH')return 'CASH';if(upper==='CHEQUE'||upper==='CHECK')return 'CHEQUE';if(upper.includes('GRAYQUEST'))return 'GrayQuest';if(upper.includes('PROPELLED'))return 'PROPELLED';if(['NEFT','RTGS','NET BANKING','NETBANKING'].includes(upper))return 'NET BANKING';if(['ONLINE PAYMENT','PG','UPI','CARD','ONLINE','CASHFREE','ICICI','HDFC'].includes(upper))return 'ONLINE PAYMENT';if(upper==='TRANSFER')return 'Transfer';return v||'Not specified';}
function collections(receipts,online,{metadata=[],users=[],programs=[],institutions=[],semesters=[],books=[]}={}){
 const students=new Map(users.filter(row=>/^Student$/i.test(row.role)).map(row=>[text(row.regno),row]));
 const names=new Map(users.map(row=>[row.email,row.name]));
 const metas=new Map(metadata.map(row=>[row.transactionid,row]));
 const programsByCode=new Map(programs.map(row=>[`${row.year}|${row.programcode}`,row]));
 const institutionsById=new Map(institutions.map(row=>[String(row._id),row.institution]));
 const semesterNames=new Map(semesters.map(row=>[text(row.semester),row.description||row.semester]));
 const bookNames=new Map(books.flatMap(row=>[[String(row._id),row.feebook],[row.feebook,row.feebook]]));
 const result=[],seen=new Set();
 // A duplicated reference is only suppressed within the same student, never across students.
 const refs=new Set(receipts.flatMap(row=>[row.transactionid,row.referenceNumber].filter(Boolean).map(ref=>`${row.regno}|${ref}`)));
 const sources=[...receipts.map(row=>({...row,source:'Counter receipt'})),...online.filter(row=>/^(success|successful|paid)$/i.test(text(row.paymentstatus))&&!refs.has(`${row.regno}|${row.refno}`)&&!refs.has(`${row.regno}|${row.gatewayrefno}`)).map(row=>({...row,transactionid:row.refno||row.gatewayrefno||String(row._id),paiddate:row.paiddate,totalpaid:row.paidamount??row.totalamount,items:row.ledgeritems||[],paymode:'ONLINE PAYMENT',referenceNumber:row.gatewayrefno||row.refno,collectedby:'OnlineStudentPortal',collectedbyname:'OnlineStudentPortal',source:row.reportSource||'Online payment'}))];
 for(const tx of sources){
  const key=`${tx.source}|${tx.regno}|${tx.transactionid||tx._id}`;if(seen.has(key))continue;seen.add(key);
  const student=students.get(text(tx.regno))||{},meta=metas.get(tx.transactionid)||{},details=legacyDetails(tx.paydetails),items=tx.items||[];
  const value=field=>join(items.map(item=>item[field]))||text(tx[field]);
  const program=programsByCode.get(`${tx.academicyear}|${tx.programcode}`)||{};
  const institution=meta.institution||tx.institution||program.institution||student.institution||'';
  const total=tx.totalpaid==null?items.reduce((sum,item)=>sum+Number(item.paidamount??item.payingamount??0),0):Number(tx.totalpaid);
  if(!Number.isFinite(total)||total<0)continue;
  const collector=tx.collectedby||meta.collectedby||'';
  result.push({_id:key,paiddate:tx.paiddate,regno:tx.regno||'',student:tx.student||meta.student?.name||student.name||'',academicyear:value('academicyear')||student.academicyear||'',transactionid:tx.receiptno||tx.transactionid||'',totalpaid:money(total),netamount:tx.cancelled?0:money(total),institution:institutionsById.get(String(institution))||institution,program:value('program')||program.program||student.program||'',programcode:value('programcode')||student.programcode||'',regulation:value('regulation'),admissionyear:value('admissionyear')||student.admissionyear||'',semester:value('semester'),semestername:meta.semestername||join(items.map(item=>semesterNames.get(text(item.semester))||item.semester))||semesterNames.get(text(tx.semester))||tx.semester||'',admissiontype:meta.admissiontype||student.quota||'',paymode:mode(tx.paymode),originalmode:tx.paymode||'',chequenumber:tx.chequenumber||tx.referenceNumber||'',chequedate:meta.chequedate||details.chequeDate||details['Cheque Date']||'',bankname:meta.bankname||details.bankName||details['Bank Name']||'',bookmastername:meta.bookmastername||join(items.map(item=>bookNames.get(item.feebook)||item.feebook)),chequebranch:meta.chequebranch||details.chequeBranch||details['Cheque Branch']||'',receiptstatus:tx.cancelled?'Cancelled':'Active',collectedby:collector,collectedbyname:tx.collectedbyname||meta.collectedbyname||names.get(collector)||collector||'Unrecorded collector',officecomments:tx.transactionremarks||'',receiptcomments:tx.remarks||'',source:tx.source,feecategory:value('feecategory'),feeitem:value('feeitem'),feegroup:value('feegroup'),gender:student.gender||'',category:student.category||'',quota:student.quota||'',_items:items});
 }
 return result.sort((a,b)=>new Date(b.paiddate||0)-new Date(a.paiddate||0));
}
function userSummary(rows){const grouped=new Map();for(const row of rows){const key=row.collectedby||row.collectedbyname;let group=grouped.get(key);if(!group){group={_id:key,collectedbyname:row.collectedbyname,...Object.fromEntries(modes.map(mode=>[mode,0])),total:0,receipts:0};grouped.set(key,group);}group[row.paymode]=money((group[row.paymode]||0)+row.netamount);group.total=money(group.total+row.netamount);group.receipts++;}return [...grouped.values()].sort((a,b)=>b.total-a.total);}
function semesterNumber(value,semesters=[]){const v=text(value);if(/^\d+$/.test(v)&&Number(v)>0)return Number(v);const known=semesters.find(row=>text(row.semester)===v);const label=known?.description||v;const number=/^(?:sem(?:ester)?[\s-]*)?(\d+)$/i.exec(label);if(number)return Number(number[1]);const roman=/^(?:sem(?:ester)?[\s-]*)?(VIII|VII|VI|IV|IX|III|II|X|V|I)$/i.exec(label);return roman?{I:1,II:2,III:3,IV:4,V:5,VI:6,VII:7,VIII:8,IX:9,X:10}[roman[1].toUpperCase()]:null;}
function structures(fees,{programs=[],institutions=[],semesters=[]}={}){
 const programsByCode=new Map(programs.map(row=>[`${row.year}|${row.programcode}`,row]));
 const institutionMap=new Map(institutions.flatMap(row=>[[String(row._id),row],[row.institution,row]]));
 const grouped=new Map();
 for(const fee of fees){const program=programsByCode.get(`${fee.academicyear}|${fee.programcode}`)||{},institution=institutionMap.get(fee.institution||program.institution)||{},sem=semesterNumber(fee.semester,semesters);
  const dimensions={admissionyear:fee.admissionyear||fee.academicyear||'',academicyear:fee.academicyear||'',institutionalias:institution.shortname||institution.institutioncode||'',institution:institution.institution||program.institution||'',program:fee.program||program.program||'',programcode:fee.programcode||'',programlevel:program.level||program.programlevelcode||'',feeitem:fee.feeeitem||'',admissiontype:fee.quota||fee.studtype||'',semesterselection:sem?'Specific Semester':text(fee.semester)||'Not specified',...Object.fromEntries(['regulation','gender','category','quota','feecategory','feegroup','Medium','feebook','cashbook','refundable','domicile','feetype'].map(field=>[field,fee[field]||'']))};
  const key=JSON.stringify(dimensions);let row=grouped.get(key);if(!row){row={_id:key,...dimensions,...Object.fromEntries(Array.from({length:8},(_,i)=>[`sem${i+1}`,0])),total:0,_items:[]};grouped.set(key,row);}
  if(sem)row[`sem${sem}`]=money((row[`sem${sem}`]||0)+money(fee.amount));row.total=money(row.total+money(fee.amount));row._items.push({...fee,feeitem:fee.feeeitem});
 }
 return [...grouped.values()];
}
const itemFields=new Set(['academicyear','program','programcode','semester','regulation','admissionyear','feecategory','feeitem','feegroup','gender','category','quota','Medium','feebook','cashbook','refundable']);
function filterRows(rows,body,definition){
 const filters=body.filters||[];if(!Array.isArray(filters)||filters.length>50)throw Error('Use up to 50 filters');
 for(const filter of filters)if(!Object.hasOwn(definition.filters,filter.field)||!Array.isArray(filter.values)||filter.values.some(value=>!['string','number'].includes(typeof value)))throw Error('Invalid filter field or values');
 const from=body.from?new Date(body.from):null,to=body.to?new Date(body.to):null;
 if(from&&!Number.isFinite(from.getTime())||to&&!Number.isFinite(to.getTime())||from&&to&&from>to)throw Error('Select a valid date range');
 const compare=(value,f)=>{const values=f.values.map(text).filter(Boolean);if(!values.length)return true;if(f.operator==='gte'||f.operator==='lte'){if(!Number.isFinite(Number(values[0])))throw Error('Enter a valid numeric value');if(value==null||value==='')return false;return f.operator==='gte'?Number(value)>=Number(values[0]):Number(value)<=Number(values[0]);}return f.operator==='contains'?text(value).toLowerCase().includes(values[0].toLowerCase()):values.includes(text(value));};
 return rows.filter(row=>{
  if(definition===definitions['daily-student']||definition===definitions['daily-user']){if(body.receiptstatus!=='All'&&row.receiptstatus!==(body.receiptstatus||'Active'))return false;}
  const itemClauses=filters.filter(f=>itemFields.has(f.field)),rowClauses=filters.filter(f=>!itemFields.has(f.field));
  const candidates=row._items?.length?row._items.map(item=>({...row,...item})): [row];
  return rowClauses.every(f=>compare(row[f.field],f))&&candidates.some(item=>(!body.year||text(item[definition.datefield==='createdAt'||definition===definitions['admission-structure']?'admissionyear':'academicyear'])===text(body.year))&&itemClauses.every(f=>compare(item[f.field],f))&&(!(from||to)||(()=>{const d=new Date(item[definition.datefield]);return Number.isFinite(d.getTime())&&(!from||d>=from)&&(!to||d<=to);})()));
 });
}
async function context(colid,regnos=[]){return {users:await User.find({colid,$or:[{role:{$not:/^Student$/i}},{role:/^Student$/i,regno:{$in:regnos}}]}).select('role name email regno institution quota gender category admissionyear program programcode').lean(),programs:await Program.find({colid}).select('year program programcode institution level programlevelcode').lean(),institutions:await Institution.find({colid}).select('institution institutioncode shortname').lean(),semesters:await Semester.find({colid}).select('semester description').lean(),books:await Book.find({colid}).select('feebook description').lean()};}
// Every receipt and successful online payment, with its fee items in _items. dated: { paiddate: { $gte, $lt } } or {}.
async function loadCollections(colid,dated={}){
  // Credit adjustments are not new money: it was counted on the day the credit was received.
  const receipts=await Receipt.find({colid,paymode:{$ne:'Credit ledger'},...dated}).sort({paiddate:-1}).lean();
  const online=await Online.find({colid,paymentstatus:/^(success|paid|successful)$/i,...dated}).sort({paiddate:-1}).lean();
  const gateway=await Gateway.find({colid,type:'Student',status:/^(success|paid|successful)$/i,...dated}).sort({paiddate:-1}).lean();
  const onlineIds=new Set(online.map(row=>String(row._id))),onlineRefs=new Set(online.flatMap(row=>[row.refno,row.gatewayrefno].filter(Boolean).map(ref=>`${row.regno}|${ref}`)));
  for(const row of gateway)if(!onlineIds.has(text(row.studentonlinepaymentid||row.sourceid))&&!onlineRefs.has(`${row.regno}|${row.refno}`)&&!onlineRefs.has(`${row.regno}|${row.txnid}`))online.push({...row,paymentstatus:row.status,reportSource:'Gateway payment',paidamount:row.paidamount||row.amount,ledgeritems:[]});
  const metadata=await Meta.find({colid,transactionid:{$in:receipts.map(row=>row.transactionid)}}).select('transactionid institution admissiontype semestername bookmastername chequedate bankname chequebranch collectedby collectedbyname student').lean();
  return collections(receipts,online,{...await context(colid,[...receipts,...online].map(row=>row.regno)),metadata});
}
async function load(kind,colid,body={}){
 const definition=definitions[kind];if(!definition)throw Error('Unknown report');let rows;
 if(kind==='admission-scholarship')rows=await scholarships.load(colid);
 else if(kind==='admission-structure')rows=structures(await Fees.find({colid,...(body.year?{academicyear:text(body.year)}:{})}).lean(),await context(colid));
 else{
  const date={};if(body.from)date.$gte=new Date(body.from);if(body.to)date.$lte=new Date(body.to);
  if(Object.values(date).some(d=>!Number.isFinite(d.getTime())))throw Error('Select a valid date range');
  const dated=Object.keys(date).length?{paiddate:date}:{};
  rows=await loadCollections(colid,dated);
 }
 const details=filterRows(rows,body,definition);
 if(kind==='admission-structure'&&body.filters?.some(f=>f.field==='semester'&&f.values.length)||kind==='admission-structure'&&(body.from||body.to)){
  // Pivot only selected source semesters/dates, rather than displaying unfiltered semester amounts.
  const selected=details.flatMap(row=>row._items.filter(item=>filterRows([{...row,...item,_items:[item]}],body,definition).length));
  rows=structures(selected,await context(colid));
 }else rows=details;
 if(kind==='daily-user')rows=userSummary(details);
 const columns={...definition.columns};
 if(kind==='daily-user')for(const row of rows)for(const field of Object.keys(row))if(!['_id','collectedbyname','total','receipts'].includes(field)&&!Object.hasOwn(columns,field))columns[field]=field;
 if(kind==='admission-structure')for(const row of rows)for(const field of Object.keys(row))if(/^sem\d+$/.test(field)&&!Object.hasOwn(columns,field))columns[field]=`Sem-${field.slice(3)}`;
 if(Object.hasOwn(columns,'total')){const label=columns.total;delete columns.total;columns.total=label;}
 return {rows:rows.map(({_items,...row})=>row),details:details.map(({_items,...row})=>row),columns};
}
async function options(kind,colid){
 const definition=definitions[kind];if(!definition)throw Error('Unknown report');const options={};
 const programs=await Program.find({colid}).select('year program programcode institution').lean();
 for(const field of ['program','programcode','institution'])options[field]=[...new Set(programs.map(row=>row[field]).filter(Boolean))].sort();
 const institutions=await Institution.find({colid}).select('institution').lean(),institutionNames=new Map(institutions.map(row=>[String(row._id),row.institution]));
 options.institution=[...new Set([...options.institution.map(value=>institutionNames.get(String(value))||value),...institutions.map(row=>row.institution)].filter(Boolean))].sort();
 const years=kind==='admission-structure'?await Fees.distinct('academicyear',{colid}):kind==='admission-scholarship'?[...await User.distinct('admissionyear',{colid,role:/^Student$/i}),...await require('../Models/ledgerstud').distinct('admissionyear',{colid})]:[...await Receipt.distinct('academicyear',{colid}),...await Receipt.distinct('items.academicyear',{colid}),...await Online.distinct('academicyear',{colid})];
 return {title:definition.title,columns:definition.columns,fields:definition.filters,years:[...new Set(years.map(text).filter(Boolean))].sort().reverse(),programs,options,note:definition.note,datefield:definition.datefield,amountfield:definition.amountfield};
}
async function fieldOptions(kind,colid,field,search=''){
 const definition=definitions[kind];if(!definition||!Object.hasOwn(definition.filters,field))throw Error('Invalid filter field');
 const values=[];
 const add=async(model,key,query={})=>values.push(...await model.distinct(key,{...query,colid}));
 if(field==='institutionalias'){await add(Institution,'shortname');await add(Institution,'institutioncode');}
 else if(field==='programlevel'){await add(Program,'level');await add(Program,'programlevelcode');}
 else if(field==='semesterselection')values.push('Specific Semester','Enroll Time','Not specified');
 else if(['program','programcode','institution'].includes(field)){
  await add(Program,field);if(field==='institution'){const masters=await Institution.find({colid}).select('institution').lean(),names=new Map(masters.map(row=>[String(row._id),row.institution]));values.splice(0,values.length,...values.map(value=>names.get(String(value))||value),...masters.map(row=>row.institution));}
 }else if(['semester','semestername'].includes(field)){
  await add(Semester,field==='semester'?'semester':'description');
 }else if(['student','collectedbyname','createdby','careofname'].includes(field))await add(User,'name',field==='student'?{role:/^Student$/i}:{role:{$not:/^Student$/i}});
 else if(field==='source')values.push(...(kind==='admission-scholarship'?['Ad-hoc','Apply scholarship','Confirm admission']:['Counter receipt','Online payment','Gateway payment']));
 else if(field==='receiptstatus')values.push('Active','Cancelled');
 else if(field==='valuetype')values.push('Amount','Percentage');
 else if(kind==='admission-structure')await add(Fees,field==='feeitem'?'feeeitem':field==='admissiontype'?'quota':field==='admissionyear'?'academicyear':field);
 else if(kind==='admission-scholarship'){
  const audit=require('../Models/adhocscholarshipds'),application=require('../Models/admissionscholarshipapplicationds');
  await add(audit,field==='scholarshipamount'?'newconcession':field==='createdby'?'actor':field);
  await add(application,({scholarshipname:'scholarship',scholarshipamount:'amount',feeitem:'sourcefeeitem',feecategory:'sourcefeecategory',actor:'user'})[field]||field);
  if(field==='admissionyear')await add(User,'admissionyear',{role:/^Student$/i});
 }else{
  const key=({totalpaid:'totalpaid',officecomments:'transactionremarks',receiptcomments:'remarks',originalmode:'paymode'})[field]||field;
  await add(Receipt,key);if(itemFields.has(field))await add(Receipt,`items.${field}`);
  if(['admissiontype','bookmastername','bankname','chequebranch'].includes(field))await add(Meta,field);
  if(['gender','category','quota','admissionyear'].includes(field))await add(User,field,{role:/^Student$/i});
  if(['regno','academicyear','programcode'].includes(field))await add(Online,field);
  if(field==='paymode')values.push(...modes);
 }
 const term=text(search).toLowerCase();return [...new Set(values.filter(value=>['string','number'].includes(typeof value)).map(text).filter(value=>value&&(!term||value.toLowerCase().includes(term))))].sort().slice(0,200);
}
module.exports={definitions,collections,structures,userSummary,mode,filterRows,load,loadCollections,options,fieldOptions};

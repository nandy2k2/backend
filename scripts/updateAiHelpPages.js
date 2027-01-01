// Regenerate after adding menu pages: node scripts/updateAiHelpPages.js
const fs=require('fs'),path=require('path');
const frontend=path.resolve(__dirname,'../../ep3-main');
const parser=require(require.resolve('@babel/parser',{paths:[frontend]}));
const ast=parser.parse(fs.readFileSync(path.join(frontend,'src/pages/menuall.js'),'utf8'),{sourceType:'module',plugins:['jsx']});
const name=node=>node?.openingElement?.name?.name;
function value(node){return node?.type==='StringLiteral'?node.value:node?.type==='JSXExpressionContainer'?value(node.expression):'';}
function attribute(node,key){return value(node.openingElement?.attributes?.find(a=>a.name?.name===key)?.value);}
function descendants(node,predicate){if(!node||typeof node!=='object')return [];let found=predicate(node)?[node]:[];for(const [key,child] of Object.entries(node))if(!['loc','start','end','extra'].includes(key)){if(Array.isArray(child))for(const item of child)found.push(...descendants(item,predicate));else if(child&&typeof child==='object')found.push(...descendants(child,predicate));}return found;}
const pages=[];
const included=group=>/enrollment|visitor.management|hr.resignation|student.leave|student.biometric.attendance|fee.configuration|audit.log|fees|admission|conduct.exam|exam.scanning|integrated.lms|nep.lms|purchase\s*2|crm.2|course.design|internal.marks|result.processing|fee.refund|user.management|academic.configuration|workload|faculty.feedback|online.exam/i.test(group);
const selected=(group,route)=>['Menu System','Menu Master','Menu Students','Menu Teacher','Menu Utility'].includes(group)||group==='Hostel leave application'||group==='Hostel application'||group==='B Pharm Assessment'||route==='/institution-coordinator-dashboard'||route==='/exam-coordinator-dashboard'||route==='/financial-accounting-dashboard'||route==='/settings-linked-username-mapping'||route==='/linked-institutions'||route==='/settings-finance-dummy-data'||route==='/settings-gst-data-generator'||route==='/settings-menu-dummy-data'||route==='/exam-coordinator-dashboard-2'||route==='/academic-coordinator-dashboard-2'||route==='/internal-marks-entry-dates-2'||route==='/conduct-exam-examroll-paid-report-2'||route==='/examroll-edit-3'||route==='/examroll-edit-4'||route==='/conduct-exam-practical-batch-assign-2'||route==='/student-data-change'||route==='/faculty-dashboard-3'||route==='/fees-dashboard-admin'||route.startsWith('/student-pay-fees-')||route==='/payroll-dashboard-2'||route==='/my-salary-tax'||route==='/recruitment-dashboard'||route==='/recruitment-my-interviews'||route==='/practical-batch-assignment'||route==='/section-master'||route==='/category-master'||route.startsWith('/transport-new-vehicle-requisition')||route.startsWith('/transport-new-requisition-')||route.startsWith('/estate-room-booking')||route==='/help-booking'||group==='Pharmacy marks processing'||group==='MCA marksheet'||route==='/settings-dummy-purchase-new-data'||route==='/settings-ayurveda-exam-dummy-data'||route==='/settings-db-backup'||route==='/management-overview-dashboard'||group==='Credit Transfer'||group==='CO PO attainment'||group==='Anti Ragging'||route==='/user-management-demo'||group==='HR Management'||group==='No Dues Certificate'||group==='HR Appraisal and Increment'||group==='360 degree feedback'||group==='University setup'||included(group)||/^\/(undertaking-1|hr-(?:leave|attendance)-dashboard-new$|my-leave-attendance$|settings-access-password|recruitment-offer-(?:templates|letter)-2|crm2-|counsellor-dashboard|telecaller-dashboard|purchase2-|conduct-exam.*wizard|internal.*wizard|fees-configuration-wizard)/i.test(route);
function visit(node,group=''){
 if(!node||typeof node!=='object')return;
 if(name(node)==='Accordion'){
  const summary=(node.children||[]).find(child=>name(child)==='AccordionSummary');
  const titles=descendants(summary,n=>name(n)==='Typography');
  const label=titles.flatMap(n=>descendants(n,c=>c.type==='JSXText'||c.type==='StringLiteral').map(n=>n.value.trim())).filter(Boolean).join(' ');
  if(label)group=label;
 }
 if(['ListItem','ListItemButton'].includes(name(node))){
  const route=attribute(node,'to'),title=descendants(node,n=>name(n)==='ListItemText').map(n=>attribute(n,'primary')).find(Boolean);
  if(route&&title&&(selected(group,route)||route==='/settings-heygen'||route==='/newbudgetanalysis2'))pages.push({group,title,path:route});
 }
 if(node.type==='ArrayExpression'&&node.elements?.length===2){
  const [route,title]=node.elements.map(value);
  if(route.startsWith('/')&&title&&(selected(group,route)||route==='/help-purchase-new'||route.startsWith('/budget2-')||route.startsWith('/gst/')||route.startsWith('/post-exam-ayurveda/')||route.startsWith('/ayurveda-marks/')||route.startsWith('/ayurveda-practical/')||route.startsWith('/onboarding/')||route==='/help-onboarding'||route.startsWith('/fa-statements/')||route.startsWith('/budget-control/')||route.startsWith('/cost-accounting/')||route.startsWith('/exam-ayurveda/')||route.startsWith('/pre-exam-ayurveda/')||route.startsWith('/additional-reports/')||route.startsWith('/journal-management/')||route.startsWith('/result-processing-3/')))pages.push({group,title,path:route});
 }
 for(const [key,child] of Object.entries(node))if(!['loc','start','end','extra'].includes(key)){if(Array.isArray(child))for(const item of child)visit(item,group);else if(child&&typeof child==='object')visit(child,group);}
}
visit(ast);
const unique=[...new Map(pages.map(p=>[`${p.group}:${p.path}`,p])).values()];
fs.writeFileSync(path.resolve(__dirname,'../services/aiHelpPages.json'),JSON.stringify(unique,null,2)+'\n');
console.log(`Generated ${unique.length} AI Help page references`);

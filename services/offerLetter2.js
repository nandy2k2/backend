const {parseDocument}=require('htmlparser2'),dom=require('domutils'),serialize=require('dom-serializer').default;
const fail=message=>Object.assign(Error(message),{status:400});
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const modes=['Include salary details','CTC','Not mentioned'];
const tags=new Set('p br strong b em i u s ol ul li table thead tbody tfoot tr th td h1 h2 h3 div span section header footer img'.split(' '));
function sanitize(html){
 const doc=parseDocument(String(html||''));
 function visit(node){
  for(const child of [...node.children||[]]){
   if(child.type==='comment'||child.type==='directive'||child.type==='script'||child.type==='style'){dom.removeElement(child);continue;}
   if(child.type==='tag'){
    if(!tags.has(child.name)){dom.removeElement(child);continue;}
    child.attribs=Object.fromEntries(Object.entries(child.attribs||{}).filter(([key,value])=>
      key==='class'&&/^[a-z0-9 _-]+$/i.test(value)||['colspan','rowspan','start','value'].includes(key)&&/^\d{1,3}$/.test(value)||key==='src'&&child.name==='img'&&value==='{{institutionlogo}}'||key==='alt'&&child.name==='img'));
    visit(child);
   }
  }
 }
 visit(doc);return serialize(doc,{encodeEntities:'utf8'});
}
const money=value=>Number(value).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
function amount(value){const number=Number(value);if(value==null||String(value).trim()===''||!Number.isFinite(number)||number<0||number>1e10||Math.abs(number*100-Math.round(number*100))>0.0001)throw fail('Enter a valid non-negative amount with up to two decimal places');return Math.round(number*100);}
function salarySummary(rows){
 const components=[];let earnings=0,deductions=0,benefits=0;
 for(const row of rows){
  if(/^(?:gross salary|net salary|net pay|total basic|total|ctc)$/i.test(String(row.component||'').trim()))continue;
  const value=amount(row.amount),type=String(row.type||'').trim().toLowerCase();
  const group=['credit','earning','earnings','addition','allowance'].includes(type)?'Earning':['deduction','debit'].includes(type)?'Deduction':['benefit','employer contribution','contribution','employer benefit'].includes(type)?'Employer benefit':null;
  if(!group||!String(row.component||'').trim())throw fail('Salary template components must have names and valid Credit/Earning, Deduction, or Employer contribution types');
  if(group==='Earning')earnings+=value;else if(group==='Deduction')deductions+=value;else benefits+=value;
  components.push({component:row.component,type:group,monthly:value/100,annual:value*12/100});
 }
 if(!components.length||!components.some(row=>row.type==='Earning'))throw fail('Select a salary template with earning components');
 return {components,monthlyctc:(earnings+benefits)/100,annualctc:(earnings+benefits)*12/100,gross:earnings/100,deductions:deductions/100,net:(earnings-deductions)/100};
}
function salaryTable(summary,values){return `<h2>Annexure I: Details of CTC Structure</h2><p>Name: ${esc(values.name)}<br/>Designation: ${esc(values.designation)}<br/>Joining date: ${esc(values.joiningdate)}</p><table><thead><tr><th>Component</th><th>Type</th><th>Monthly (INR)</th><th>Annual (INR)</th></tr></thead><tbody>${summary.components.map(row=>`<tr><td>${esc(row.component)}</td><td>${esc(row.type)}</td><td>${money(row.monthly)}</td><td>${money(row.annual)}</td></tr>`).join('')}<tr><th colspan="2">CTC</th><th>${money(summary.monthlyctc)}</th><th>${money(summary.annualctc)}</th></tr><tr><td colspan="2">Net pay after listed deductions</td><td>${money(summary.net)}</td><td>${money(summary.net*12)}</td></tr></tbody></table>`;}
function render(template,input,summary){
 if(!modes.includes(input.salarymode))throw fail('Select a valid salary option');
 const values={...input},html=sanitize(template);
 const monthly=input.salarymode==='CTC'?amount(input.ctc)/100:input.salarymode==='Include salary details'?summary?.monthlyctc:null;
 if(input.salarymode==='Include salary details'&&!summary)throw fail('Select a salary template');
 values.salary=values.ctc=values.monthlyctc=monthly==null?'':money(monthly);
 values.annualctc=monthly==null?'':money(monthly*12);
 values.salaryclause=monthly==null?'':`Your CTC shall be INR ${money(monthly)} per month.${input.salarymode==='Include salary details'?' Detailed salary components are provided in Annexure I.':''}`;
 values.annexurereference=input.salarymode==='Include salary details'?', including the annexure referred therein,':'';
 values.salarydetails=input.salarymode==='Include salary details'?salaryTable(summary,values):'';
 const fields=[...html.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map(match=>match[1].toLowerCase());
 const unknown=[...new Set(fields.filter(field=>!Object.hasOwn(values,field)))];if(unknown.length)throw fail('Unknown merge fields: '+unknown.join(', '));
 const labels={contractenddate:'contract end date',bondenddate:'bond end date',department:'department / area',jurisdiction:'jurisdiction / place',signatoryname:'signatory name',signatorydesignation:'signatory designation'};
 for(const field of Object.keys(labels))if(fields.includes(field)&&!String(values[field]||'').trim())throw fail(`Enter ${labels[field]}`);
 let output=html.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g,(_,field)=>field.toLowerCase()==='salarydetails'?values.salarydetails:['candidateaddress','institutionaddress'].includes(field.toLowerCase())?esc(values[field.toLowerCase()]||'').replace(/\r?\n/g,'<br/>'):esc(values[field.toLowerCase()]||''));
 const doc=parseDocument(output);
 for(const node of dom.getElementsByTagName('img',doc,true))if(!node.attribs.src)dom.removeElement(node);
 for(const node of dom.findAll(n=>n.type==='tag'&&['p','li','section'].includes(n.name),doc.children))if(!dom.textContent(node).trim()&&!dom.getElementsByTagName('img',node,true).length)dom.removeElement(node);
 output=serialize(doc,{encodeEntities:'utf8'});
 return {html:output,summary:input.salarymode==='Include salary details'?summary:monthly==null?null:{monthlyctc:monthly,annualctc:monthly*12}};
}
const styles=`@page{size:A4;margin:18mm}*{box-sizing:border-box}body{font-family:'Times New Roman',serif;font-size:12pt;line-height:1.45;color:#111;background:white;margin:0}p{margin:0 0 10pt}h1{font-size:18pt;margin:6pt 0}h2{font-size:14pt}li{margin-bottom:8pt}table{width:100%;border-collapse:collapse;font-size:10pt}th,td{border:1px solid #444;padding:6pt;text-align:left}.signature-table td,.signature-table th{border:0;padding:0}.signature-table{margin:10pt 0}thead{display:table-header-group}tr{break-inside:avoid}.letterhead{text-align:center;border-bottom:1px solid #777;padding-bottom:10pt;margin-bottom:18pt}.letterhead img{max-height:65px;max-width:140px}.salary-annexure{break-before:page}.salary-annexure:empty{display:none}img{object-fit:contain}section,div{overflow-wrap:anywhere}`;
module.exports={sanitize,render,salarySummary,amount,styles,modes,fail};

// Mechanical import of the supplied letters. Only anonymized HTML is committed.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const mammoth=require('mammoth'),{parseDocument}=require('htmlparser2'),dom=require('domutils'),serialize=require('dom-serializer').default;
const source=process.argv[2]||'/Users/suman/Downloads/letterformatandsalarysheet';
const files=['Admin Appointment Latter.docx','Admission Cheque Appointment Letter.docx','Admission Contaract Appointment letter.docx','Admission No Cheque Offer letter.docx','Faculty Appointment Letter.docx','Faculty Offer Letter.docx','Placement Appointment Letter.docx'];
const esc=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const set=(node,html)=>{node.children=parseDocument(html).children;for(const child of node.children)child.parent=node;};
(async()=>{
 const result=[];
 for(const [index,file]of files.entries()){
  const filename=path.join(source,file),raw=await mammoth.convertToHtml({path:filename}),doc=parseDocument(raw.value);
  const top=doc.children.filter(n=>n.type==='tag'),date=top.findIndex(n=>/^Date\s*:/i.test(dom.textContent(n).trim()));
  let subject=top.findIndex(n=>/^Subject:/i.test(dom.textContent(n).trim()));
  if(subject<0){const intro=top.findIndex(n=>/^Appointment & Commencement:/i.test(dom.textContent(n).trim()));if(intro>=0){const node=parseDocument('<p>Subject:</p>').children[0];dom.prepend(top[intro],node);top.splice(intro,0,node);subject=intro;}}
  if(date<0||subject<0)throw Error('Date/recipient not found: '+file);
  const recipient=parseDocument('<p>To,<br/><strong>{{name}}</strong><br/>{{candidateaddress}}<br/>Designation: {{designation}}</p>').children[0];
  for(let i=date+1;i<subject;i++)dom.removeElement(top[i]);dom.appendChild(top[date].parent,recipient);dom.removeElement(recipient);dom.prepend(top[subject],recipient);
  set(top[date],'Date: {{letterdate}}');set(top[subject],`<strong>Subject: ${file.includes('Offer')||file.includes('Contaract')?'Offer':'Appointment'} Letter for the post of {{designation}}</strong>`);
  for(const table of dom.getElementsByTagName('table',doc,true)){if(/Annexure.?I|Details of CTC Structure|Components in Salary/i.test(dom.textContent(table)))dom.removeElement(table);else table.attribs.class='signature-table';}
  for(const image of dom.getElementsByTagName('img',doc,true))dom.removeElement(image);
  const targets=dom.findAll(n=>n.type==='tag'&&['p','li'].includes(n.name)&&!dom.findOne(child=>child.type==='tag'&&['p','li'].includes(child.name),n.children||[],true),doc.children);
  for(const node of targets){
   let text=dom.textContent(node).trim();if(!text){dom.removeElement(node);continue;}
   if(/(?:Your CTC|Thus, your CTC|Compensation: Your CTC)/i.test(text)&&!/^I,/.test(text)){
    if(text.includes('Your appointment shall be on a fixed-term')||text.includes('You are required to serve')||text.includes('You shall be governed'))throw Error('Unexpected combined salary paragraph: '+file);
    set(node,'{{salaryclause}}');continue;
   }
   text=text.replace(/St\. Kabir Institute of Professional Studies,\s*(?:Nr\.|Near)[\s\S]*?(?= on the following)/g,'{{institutionname}}, {{institutionaddress}}')
    .replace(/SKIPS University,\s*411[\s\S]*?(?= on the following)/g,'{{institutionname}}, {{institutionaddress}}')
    .replace(/St\. Kabir Institute of Professional Studies|SKIPS University|SKIPS/g,'{{institutionname}}')
    .replace(/Associate Professor in the area of Marketing and Advisor\s*[–-]\s*Corporate Relations/g,'{{designation}} in the area of {{department}}')
    .replace(/Associate Professor and Advisor\s*[–-]\s*Corporate Relations|Assistant Professor|Associate Professor|Admin Assistant|Admission Counsellor|Admission Officer|Admission Manager|Placement Manager/g,'{{designation}}')
    .replace(/in the area of Marketing/g,'in the area of {{department}}')
    .replace(/Dr\. Vaishali Trivedi|Dr\. Gurpreet Singh Arora/g,'{{signatoryname}}')
    .replace(/\b(?:Director|Provost),\s*\{\{institutionname\}\}/g,'{{signatorydesignation}}, {{institutionname}}')
    .replace(/Designation:\s*Director/g,'Designation: {{signatorydesignation}}')
    .replace(/31st July,?\s*2027/g,'{{bondenddate}}')
    .replace(/1st April,?\s*2026/g,'{{contractenddate}}')
    .replace(/\b\d{1,2}[/-]\d{1,2}[/-]20\d{2}\b|\b\d{1,2}(?:st|nd|rd|th)?\s+(?:January|February|March|April|May|June|July|August|September|October|November|December),?\s+20\d{2}\b/g,'{{joiningdate}}')
    .replace(/Ahmedabad,?\s*Gujarat|Ahmedabad city|Ahmedabad/g,'{{jurisdiction}}')
    .replace(/I,\s*_{3,}/g,'I, {{name}}')
    .replace(/Employee Name:\s*_{3,}/g,'Employee Name: {{name}} ')
    .replace(/,\s*including the annexure referred therein,/g,'{{annexurereference}}');
   // Preserve the original inline emphasis when no source-specific value changed.
   if(text!==dom.textContent(node).trim())set(node,esc(text).replace(/\n/g,'<br/>'));
  }
  let number=1;for(const list of dom.getElementsByTagName('ol',doc,true)){list.attribs.start=String(number);for(const item of list.children.filter(n=>n.name==='li'))item.attribs.value=String(number++);}
  const body=serialize(doc,{encodeEntities:'utf8'});
  const forbidden=/Raj Bhavsar|Dipalee Darji|Beenal Shah|Bhavna Sadhnani|Neeraj Arora|Jignesh Vidani|Ravi Jaiswal|Vaishali Trivedi|Gurpreet Singh Arora|SKIPS|St\. Kabir|29,000|32,900|1,10,000|65,000|37400-67000|3800\d\d|382\d\d\d/;
  if(forbidden.test(body))throw Error('Unremoved personal/sample information: '+file+' '+body.match(forbidden)?.[0]);
  result.push({templateid:`provided_${index+1}`,templatename:file.replace(/\.docx$/,'').replace('Latter','Letter').replace('Contaract','Contract'),sourcefile:file,sourcehash:crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex'),jobrole:file.startsWith('Faculty')?'Faculty':file.startsWith('Admission')?'Admission':file.startsWith('Placement')?'Placement':'Administration',status:'Active',description:'Imported and parameterized from the supplied document',htmlcontent:`<header class="letterhead"><img src="{{institutionlogo}}" alt="Institution logo"/><h1>{{institutionname}}</h1><p>{{institutionaddress}}</p></header>${body}<section class="salary-annexure">{{salarydetails}}</section>`});
 }
 fs.writeFileSync(path.join(__dirname,'../services/offerLetter2Presets.json'),JSON.stringify(result,null,2)+'\n');console.log('Imported '+result.length+' anonymized templates');
})().catch(e=>{console.error(e.message);process.exitCode=1;});

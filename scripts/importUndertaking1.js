const fs=require('node:fs'),path=require('node:path'),mammoth=require('mammoth');
async function main(){
 const source=process.argv[2];if(!source)throw Error('Provide the Admin Undertaking 2 Year.docx path');
 let {value:html}=await mammoth.convertToHtml({path:source});
 html=html.replaceAll('Kiran Bhatt','{{name}}').replace(/Librarian\s*/g,'{{designation}} ').replaceAll('St. Kabir Institute of Professional Studies','{{institutionname}}').replaceAll('Ahmedabad','{{institutionaddress}}');
 html=html.replace(/I,_{3,},/g,'I, <strong>{{name}}</strong>,').replace(/(<strong>Name:<\/strong>)\s*_{3,}/g,'$1 {{name}}').replace(/(<strong>Date:<\/strong>)\s*_{3,}/g,'$1 {{date}}');
 let list=0;html=html.replace(/<ol>/g,()=>++list===2?'<ol start="3">':'<ol>');
 if(/Kiran Bhatt|Librarian|St\. Kabir|Ahmedabad/.test(html))throw Error('Source-specific details remain');
 fs.writeFileSync(path.join(__dirname,'../services/undertaking1Template.json'),JSON.stringify({source:'Admin Undertaking 2 Year.docx',html},null,2)+'\n');
}
main().catch(e=>{console.error(e);process.exitCode=1;});

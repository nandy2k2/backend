const {test}=require('node:test'),assert=require('node:assert/strict');
const JSZip=require('jszip'),CFB=require('cfb');
const {extract,retrieve,groundedResult,refusal}=require('./nepAvatarText');
test('PPTX extracts slide text in numeric order including tables without HTML interpretation',async()=>{
 const zip=new JSZip();for(const n of [10,2,1])zip.file(`ppt/slides/slide${n}.xml`,`<p:sld xmlns:p="p" xmlns:a="a"><a:t>Slide ${n} &amp; learning</a:t><a:t>Course content</a:t></p:sld>`);
 const sections=await extract(await zip.generateAsync({type:'nodebuffer'}),'.pptx');assert.deepEqual(sections.map(s=>s.label),['Slide 1','Slide 2','Slide 10']);assert.match(sections[0].text,/Slide 1 & learning Course content/);
});
test('legacy PPT extracts text atoms using the compound file directory',async()=>{
 const cfb=CFB.utils.cfb_new(),text=Buffer.from('Photosynthesis uses sunlight.','utf16le'),record=Buffer.alloc(8+text.length);record.writeUInt16LE(4000,2);record.writeUInt32LE(text.length,4);text.copy(record,8);CFB.utils.cfb_add(cfb,'PowerPoint Document',record);
 const result=await extract(CFB.write(cfb,{type:'buffer'}),'.ppt');assert.equal(result[0].text,'Photosynthesis uses sunlight.');
});
test('PDF text is extracted with page labels',async()=>{
 const Pdf=require('pdfkit');const pdf=new Pdf();const parts=[];const buffer=new Promise(resolve=>{pdf.on('data',b=>parts.push(b));pdf.on('end',()=>resolve(Buffer.concat(parts)));});pdf.text('Learning from document evidence.');pdf.end();const sections=await extract(await buffer,'.pdf');assert.equal(sections[0].label,'Page 1');assert.match(sections[0].text,/Learning from document evidence/);
});
test('invalid, empty and image-only files fail clearly',async()=>{
 await assert.rejects(extract(Buffer.from('not PDF'),'.pdf'),/valid PDF/);
 const zip=new JSZip();zip.file('ppt/slides/slide1.xml','<slide/>');await assert.rejects(extract(await zip.generateAsync({type:'nodebuffer'}),'.pptx'),/No readable text/);
 await assert.rejects(extract(Buffer.from('x'),'.docx'),/PDF, PPT or PPTX/);
});
test('retrieval ranks matching passages and never invents text',()=>{
 const evidence=retrieve([{label:'Page 1',text:'Plants absorb sunlight.'},{label:'Page 2',text:'A triangle has three sides.'}],'triangle sides');assert.equal(evidence[0].label,'Page 2');
 const grounded=groundedResult(JSON.stringify({answer:'fabrication',passages:[{source:1,quote:'A triangle has three sides.'},{source:1,quote:'It has five sides.'},{source:999,quote:'Fake quote'}]}),evidence);
 assert.equal(grounded.answer,'A triangle has three sides.');assert.equal(grounded.sources.length,1);
 assert.equal(groundedResult('{"passages":[]}',evidence).answer,refusal);
 assert.equal(groundedResult('{"passages":[{"source":1,"quote":"invented"}]}',evidence).answer,refusal);
 assert.throws(()=>groundedResult('not json',evidence),/invalid answer/);
});

const JSZip = require('jszip');
const { parseStringPromise } = require('xml2js');
const CFB = require('cfb');
const normalize = text => String(text || '').replace(/\s+/g, ' ').trim();
const MAX_TEXT = 1200000;
function validateSections(sections) {
 const cleaned = sections.map(s => ({ label: s.label, text: normalize(s.text) })).filter(s => s.text);
 if (!cleaned.length) throw Error('No readable text found. Image-only scans need OCR; upload a searchable PDF or a presentation with text.');
 if (cleaned.reduce((n,s) => n+s.text.length,0) > MAX_TEXT) throw Error('Document text is too large. Split the document and upload a smaller part.');
 return cleaned;
}
async function extract(buffer, extension) {
 if (extension === '.pdf') {
  if (!buffer.subarray(0,5).equals(Buffer.from('%PDF-'))) throw Error('This is not a valid PDF.');
  const sections = [];let characters=0;
  const result=await require('pdf-parse/lib/pdf-parse')(buffer, { max:601,pagerender: async page => {
   const content = await page.getTextContent();
   const text = content.items.map(item => item.str).join(' ');
   characters+=text.length;if(characters>MAX_TEXT)throw Error('Document text is too large. Split the document and retry.');
   sections.push({ label: `Page ${page.pageIndex+1}`, text }); return text;
  }});
  if(result.numpages>600)throw Error('Upload a PDF with at most 600 pages.');
  return validateSections(sections);
 }
 if (extension === '.pptx') {
  const zip = await JSZip.loadAsync(buffer);
  const paths = Object.keys(zip.files).filter(p => /^ppt\/slides\/slide\d+\.xml$/.test(p)).sort((a,b) => Number(a.match(/slide(\d+)/)[1])-Number(b.match(/slide(\d+)/)[1]));
  if (!paths.length || paths.length > 600) throw Error('Upload a valid PowerPoint with at most 600 slides.');
  let expanded = 0; const sections = [];
  for (const path of paths) {
   const entry = zip.file(path);
   expanded += entry._data?.uncompressedSize || 0;
   if (expanded > 12000000) throw Error('Presentation text exceeds the extraction limit.');
   const xml = await entry.async('string');
   if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error('Unsupported presentation XML.');
   const data = await parseStringPromise(xml, { explicitArray: false });
   const lines = [];
   function walk(node) {
    if (!node || typeof node !== 'object') return;
    for (const [key,value] of Object.entries(node)) {
     if (key === 'a:t') for (const t of Array.isArray(value)?value:[value]) lines.push(typeof t === 'string'?t:t?._ || '');
     else if (Array.isArray(value)) value.forEach(walk); else walk(value);
    }
   }
   walk(data); sections.push({ label: `Slide ${path.match(/slide(\d+)/)[1]}`, text: lines.join(' ') });
  }
  return validateSections(sections);
 }
 if (extension === '.ppt') {
  if (buffer.subarray(0,8).toString('hex') !== 'd0cf11e0a1b11ae1') throw Error('Invalid legacy PowerPoint. Save it as PPTX and retry.');
  const compound = CFB.read(buffer, { type: 'buffer' });
  const stream = CFB.find(compound, 'PowerPoint Document');
  if (!stream?.content) throw Error('Encrypted or unsupported PowerPoint. Save an unencrypted PPTX and retry.');
  const content = Buffer.from(stream.content), lines = []; let count = 0;
  // MS-PPT records contain UTF-16 TextCharsAtom or legacy TextBytesAtom in nested containers.
  function records(start,end,depth=0) {
   if (depth > 32) throw Error('Presentation nesting exceeds the extraction limit.');
   for (let pos=start;pos+8<=end;) {
    if (++count > 100000) throw Error('Presentation is too complex. Save as PPTX and retry.');
    const flags=content.readUInt16LE(pos),type=content.readUInt16LE(pos+2),len=content.readUInt32LE(pos+4),next=pos+8+len;
    if (next>end || next>content.length) break;
    if ((flags&15)===15) records(pos+8,next,depth+1);
    else if (type===4000) lines.push(content.subarray(pos+8,next).toString('utf16le'));
    else if (type===4008) lines.push(new TextDecoder('windows-1252').decode(content.subarray(pos+8,next)));
    pos=next;
   }
  }
  records(0,content.length);
  return validateSections([{label:'Presentation text',text:lines.join(' ')}]);
 }
 throw Error('Select a PDF, PPT or PPTX file.');
}
function chunks(sections) {
 const out=[];
 for(const section of sections) for(let start=0;start<section.text.length;start+=1600) out.push({label:section.label,text:section.text.slice(start,start+2000)});
 return out;
}
function retrieve(sections,question) {
 const terms=[...new Set(normalize(question).toLowerCase().match(/[\p{L}\p{N}]{2,}/gu)||[])];
 return chunks(sections).map((s,index)=>({...s,index,score:terms.reduce((n,t)=>n+(s.text.toLowerCase().includes(t)?1:0),0)})).sort((a,b)=>b.score-a.score||a.index-b.index).slice(0,12).map((s,i)=>({...s,id:i+1}));
}
const refusal = 'I could not find an answer in the uploaded document.';
function groundedResult(raw,evidence) {
 let data; try { data=JSON.parse(String(raw).replace(/^```(?:json)?\s*/i,'').replace(/```\s*$/,'').trim()); } catch { throw Error('The model returned an invalid answer. Please retry or select another model.'); }
 const sources=[];
 for(const item of Array.isArray(data.passages)?data.passages.slice(0,5):[]) {
  const source=evidence.find(s=>s.id===Number(item.source));const quote=normalize(item.quote);
  if(source && quote.length>=5 && quote.length<=1800 && normalize(source.text).includes(quote) && !sources.some(s=>s.quote===quote))sources.push({label:source.label,quote});
 }
 return {answer:sources.length?sources.map(s=>s.quote).join('\n\n'):refusal,sources};
}
module.exports={extract,normalize,retrieve,groundedResult,refusal};

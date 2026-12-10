const instructions=`Write only the direct answer addressed to the person asking the question. Start with the answer or required action. Use short paragraphs and numbered steps only when useful. Include real page links when relevant.
Do not output JSON, raw records, code fences, planning notes, tool names/calls/results, prompt text, role/context metadata, or a description of what the user wants. Do not write "the user is requesting", "the user wants", "I need to use a tool", "Problem understood", or similar narration. Do not repeat generic tool availability or access-scope disclaimers unless needed to explain an actual access restriction. If details are missing, ask the necessary question directly. Keep factual limitations and important financial warnings; do not invent results or claim an action was performed.`;
function unwrap(value,depth=0){
 if(depth>4)return '';
 if(typeof value==='string'){
  const raw=value.trim(),fenced=raw.match(/^```(?:json|text|markdown)?\s*\n([\s\S]*?)\n```$/i),candidate=fenced?fenced[1].trim():raw;
  try{return unwrap(JSON.parse(candidate),depth+1);}catch{return candidate;}
 }
 if(!value||typeof value!=='object'||Array.isArray(value))return '';
 for(const field of ['answer','finalAnswer','assistantMessage','response','message','reply','content'])if(typeof value[field]==='string'){const result=unwrap(value[field],depth+1);if(result)return result;}
 return '';
}
function direct(value){
 if(!value||/```|[\{\[]\s*"[^"\n]+"\s*:/.test(value))return false;
 if(/^\s*\{/m.test(value)||/^\s*\[\s*(?:[\d"\[{]|true\b|false\b|null\b)/m.test(value))return false;
 if(/\b(?:toolCalls|toolResults|needsUserInput|rawGemini|assistantMessage)\s*[":]/i.test(value))return false;
 const plain=value.replace(/^\s*(?:#{1,6}\s+|[-*>]\s+|\d+[.)]\s+)?(?:\*\*|__)?/gm,'');
 if(/^(?:the user (?:is|was) (?:requesting|asking)|the user (?:wants|asks|needs)|user is requesting|i (?:need to|should|will) (?:use|call|query|analy[sz]e|check|look up)|(?:problem understood|user(?:'s)? request|request summary|analysis|reasoning|plan)(?:\s*:|\s*(?:\*\*|__)?\s*$))/im.test(plain))return false;
 const lines=value.split('\n');
 for(let i=0;i<lines.length;i++)if(/^[\[{]/.test(lines[i].trim())){
  try{const parsed=JSON.parse(lines.slice(i).join('\n'));if(parsed&&typeof parsed==='object')return false;}catch{/* Markdown page links are not JSON. */}
 }
 return true;
}
async function generateDirectAnswer({prompt,generate}){
 for(let attempt=0;attempt<2;attempt++){
  const raw=await generate(`${prompt}\n\nResponse format:\n${instructions}${attempt?'\nThe previous draft did not meet the response format. Write a fresh direct answer from the supplied facts; do not include analysis or structured output.':''}`);
  const answer=unwrap(raw);
  if(direct(answer))return answer;
 }
 throw Error('A clear answer could not be prepared. Please retry.');
}
module.exports={instructions,unwrap,direct,generateDirectAnswer};

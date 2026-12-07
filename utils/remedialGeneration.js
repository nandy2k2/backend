const text=value=>String(value??'').trim();
function generationOptions(body={}){
 const additionalprompt=text(body.additionalprompt);
 if(additionalprompt.length>6000)throw Error('Additional prompt must be 6,000 characters or fewer');
 const model=text(body.model).replace(/^models\//,'');
 if(model&&!/^gemini-[a-zA-Z0-9._-]{1,120}$/.test(model))throw Error('Enter a valid Gemini model ID');
 return {model,additionalprompt,graphics:body.graphics===true};
}
function materialPrompt(item,concept,options={}){
 return `Create ${options.graphics?'a graphics-rich, visually explained':'compact'} HTML remedial course material for the academic concept identified from the question.
Course: ${item.course} (${item.coursecode})
Identified concept: ${concept}
Original question where student scored low: ${item.question}
Student score: ${item.marks}/${item.maxmarks}
Focus on the identified concept, not merely the wording of the question.
Include: simple explanation, prerequisites, worked examples, practical applications, practice questions, and common mistakes.
${options.graphics?`Create at least three distinct, concept-specific visual explanations: labelled inline SVG diagrams, a step-by-step flowchart, and a visual worked example or comparison table. Use accurate subject-specific illustrations, not decorative placeholders. Each diagram needs a short explanatory caption and accessible title. Use SVG viewBox with responsive width and legible labels. Use restrained contrasting colours and print-friendly CSS. Arrange text beside or below each visual; keep equations and labels unclipped on mobile. No external image URLs, JavaScript, canvas, external libraries, animation, forms or embedded frames. Return an HTML fragment with inline styles/SVG; no document/head/body tags.`:'Return HTML only, no markdown fences.'}
${options.additionalprompt?`Additional faculty instructions (keep the same academic concept and output format):\n${options.additionalprompt}`:''}`;
}
function graphicsDocument(generated,title){
 return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'"><title>${String(title).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}</title><style>body{font:16px Arial,sans-serif;line-height:1.6;color:#172329;margin:0;padding:24px;max-width:1100px;margin-inline:auto;overflow-wrap:anywhere}svg{max-width:100%;height:auto;display:block}table{width:100%;border-collapse:collapse}td,th{border:1px solid #b6c6ca;padding:8px}figure{margin:18px 0}figcaption{font-size:14px}*{box-sizing:border-box}@media(max-width:600px){body{padding:12px}}@media print{svg,figure{break-inside:avoid}}</style></head><body>${generated}</body></html>`;
}
module.exports={generationOptions,materialPrompt,graphicsDocument};

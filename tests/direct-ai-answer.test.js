const test=require('node:test'),assert=require('node:assert/strict');
const {unwrap,direct,generateDirectAnswer}=require('../services/directAiAnswer');
test('unwraps a final answer from structured/fenced responses without exposing metadata',()=>{
 assert.equal(unwrap('```json\n{"answer":"Open [Refund report](/fee-refund-report).","toolCalls":[]}\n```'),'Open [Refund report](/fee-refund-report).');
 assert.equal(unwrap('{"response":{"secret":"hidden"},"reply":"Your application is pending."}'),'Your application is pending.');
 assert.equal(unwrap('{"toolCalls":[{"name":"lookup"}]}'),'');
});
test('rejects raw JSON, internal metadata and third-person request narration',()=>{
 for(const value of ['The user is requesting a refund workflow.','**The user is requesting** a workflow.','## Problem understood','The user wants to know the fees.','Analysis: use the lookup.','User request: tell the workflow.','I need to use a tool.','Open the page.\n{"regno":"R1"}','{bad: data}','Values:\n[1,2,3]','toolCalls: []'])assert.equal(direct(value),false,value);
 assert.equal(direct('Open [Cancelled students report](/cancelled-students-report).\nSet status to 1 only after administrator approval; this does not reverse a refund.'),true);
 assert.equal(direct('Which student registration number should I check?'),true);
});
test('rewrites an unsuitable draft once and returns only a direct answer',async()=>{
 const prompts=[],drafts=['The user is requesting where to see fees.','Open [Exam fees report](/exam-fees-report), select the academic year and load.'];
 const result=await generateDirectAnswer({prompt:'Fees question and facts',generate:async prompt=>{prompts.push(prompt);return drafts.shift();}});
 assert.equal(result,'Open [Exam fees report](/exam-fees-report), select the academic year and load.');assert.equal(prompts.length,2);assert.match(prompts[0],/Do not output JSON/);assert.match(prompts[1],/previous draft/);
});
test('never returns internal data when both drafts fail validation',async()=>{let count=0;await assert.rejects(()=>generateDirectAnswer({prompt:'question',generate:async()=>{count++;return '{"toolCalls":[],"reason":"internal"}';}}),/clear answer/);assert.equal(count,2);});

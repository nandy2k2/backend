const text=value=>String(value??'').trim();
function paise(value){const amount=Number(value),result=Math.round(amount*100);if(!['number','string'].includes(typeof value)||text(value)===''||!Number.isFinite(amount)||amount<0||!Number.isSafeInteger(result)||Math.abs(amount*100-result)>.00001)throw Error('Enter a non-negative amount with at most two decimal places');return result;}
function approvalAmounts(gross,deduction,requested){const approved=paise(gross),deduct=paise(deduction);if(!approved||approved>requested)throw Error('Approved amount must be positive and cannot exceed the requested amount');if(deduct>approved)throw Error('Deduction cannot exceed the approved amount');return {approvedPaise:approved,deductionPaise:deduct,netPaise:approved-deduct};}
function workflowFor(workflows,snapshot){
 const fields=['academicyear','programcode','institution'];
 const matches=workflows.filter(w=>w.active&&fields.every(field=>!text(w[field])||text(w[field])===text(snapshot[field]))).map(w=>({w,specificity:fields.filter(field=>text(w[field])).length})).sort((a,b)=>(b.w.priority||0)-(a.w.priority||0)||b.specificity-a.specificity);
 if(!matches.length)throw Error('No active refund approval workflow matches this request');
 if(matches[1]&&(matches[0].w.priority||0)===(matches[1].w.priority||0)&&matches[0].specificity===matches[1].specificity)throw Error('Multiple approval workflows match. Set different priorities.');
 return matches[0].w;
}
function canReview(request,actor){const level=request.levels?.[request.currentLevel];if(!level||!['Submitted','In Review'].includes(request.state))return false;if(!request.allowSelfApproval&&text(request.createdby).toLowerCase()===text(actor.email).toLowerCase())return false;return level.kind==='Role'?text(level.role).toLowerCase()===text(actor.role).toLowerCase():(level.emails||[]).some(email=>text(email).toLowerCase()===text(actor.email).toLowerCase());}
const reserved=request=>['Submitted','In Review'].includes(request.state)?request.requestedPaise:['Approved','Partially Paid','Paid'].includes(request.state)?request.approvedPaise:0;
// Mirrored payments are already covered by the standalone request's gross reservation.
function availablePaise(ledger,requests,legacy=[]){const legacyGross=legacy.reduce((sum,row)=>sum+Math.max(0,Math.round(Number(row.grossrefund||row.refunded||row.refundedamount||0)*100)),0),old=Math.max(0,Math.round(Number(ledger.refundedamount||0)*100)-Math.max(0,Number(ledger.feeRefundSyncedPaise||0)),Math.round(Number(ledger.refundamount||0)*100),legacyGross);return Math.max(0,Math.round(Number(ledger.paid||0)*100)-old-requests.reduce((sum,row)=>sum+reserved(row),0));}
module.exports={text,paise,approvalAmounts,workflowFor,canReview,reserved,availablePaise};

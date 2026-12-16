const {test}=require('node:test'),assert=require('node:assert/strict');
const m=require('./indirectTaxMath'),{report}=require('./indirectTaxReports');
const gstin='29ABCDE1234F1Z5',base={gstin,period:'2026-12',docno:'INV-1',docdate:'2026-12-01',doctype:'Invoice',lineid:'1',party:'Example vendor',partygstin:'29ABCDE1234F2Z4',direction:'Purchase',supply:'B2B',hsn:'9983',taxable:1000,rate:18,taxmode:'CGST+SGST',cess:0,rcm:'No',rcmpaid:'No',itc:'Eligible'};
const rec=(kind,data,id='1')=>({_id:id,kind,data,revision:0,void:false});
test('tax math computes paise, splits odd paise without loss, signs credit notes and never trusts injected amounts',()=>{
 const d=m.normalize('books',{...base,igst:90000,cgst:99999,sgst:99999});assert.equal(d.cgst,90);assert.equal(d.sgst,90);assert.equal(d.total,1180);
 const odd=m.normalize('books',{...base,taxable:0.05,rate:10});assert.equal(odd.cgst+odd.sgst,0.01);
 assert.equal(m.signed({...d,doctype:'Credit note'}).tax,-180);
 assert.throws(()=>m.normalize('books',{...base,taxable:-1}));assert.throws(()=>m.normalize('books',{...base,taxable:1.001}));
});
test('strict dates, GSTIN, exemptions and ITC decisions are validated',()=>{
 assert.throws(()=>m.normalize('books',{...base,docdate:'2026-02-30'}));assert.throws(()=>m.normalize('books',{...base,partygstin:'bad'}));
 assert.throws(()=>m.normalize('books',{...base,supply:'Exempt'}));assert.throws(()=>m.normalize('books',{...base,itc:'Blocked'}));
 assert.throws(()=>m.normalize('books',{...base,doctype:'Credit note'}));assert.throws(()=>m.normalize('books',{...base,taxmode:'None'}));
 assert.throws(()=>m.normalize('books',{...base,taxmode:'CGST+SGST',placeofsupply:'19'}));
});
test('invoice reconciliation sums lines, checks component differences, missing sides and period timing',()=>{
 const a=m.normalize('books',base),b={...a,lineid:'2'},portal={...a,taxable:2000,cgst:180,sgst:180};
 assert.equal(m.reconcile([a,b],[portal])[0].status,'Matched');
 assert.equal(m.reconcile([a],[{...a,cgst:0,igst:90}])[0].status,'Mismatch');
 assert.equal(m.reconcile([a],[])[0].status,'Only in books');assert.equal(m.reconcile([],[a])[0].status,'Only in statement');
 assert.equal(m.reconcile([a,a],[portal])[0].status,'Duplicate lines');assert.equal(m.reconcile([a],[{...a,period:'2027-01'}]).length,2);
});
test('RCM and blocked ITC cannot be counted as eligible; adjustments affect net credit',()=>{
 const d=m.normalize('books',base),rows=[rec('books',d),rec('books',{...d,rcm:'Yes'},'2'),rec('books',{...d,itc:'Blocked'},'3'),rec('adjustment',{gstin,period:'2026-12',bookid:'1',action:'Reversal',cgst:10,sgst:10},'a'),rec('adjustment',{gstin,period:'2026-12',bookid:'1',action:'Reclaim',cgst:5,sgst:5},'b')];
 const result=report('itc',rows).rows;assert.equal(result[0].netcredit,170);assert.equal(result[1].eligiblecredit,0);assert.equal(result[2].eligiblecredit,0);assert.equal(report('blocked',rows).rows.length,1);
 assert.equal(report('output',rows).rows[0].tax,180);
});
test('GSTR3B sections compare component totals, GL distinguishes deposit from discharge and uses institution',()=>{
 const d=m.normalize('books',{...base,direction:'Sales'}),rows=[rec('registration',{gstin,institution:'College',cgstaccount:'CGST',sgstaccount:'SGST'}),rec('books',d),rec('gstr3b',{gstin,period:'2026-12',section:'Outward',cgst:90,sgst:90}),rec('payment',{gstin,period:'2026-12',purpose:'Deposit',cgst:90,sgst:90})];
 assert.equal(report('gstr3b-reconciliation',rows).rows.find(r=>r.section==='Outward').status,'Matched');
 const journals=[{_id:'j',account:'CGST',institution:'College',activitydate:'2026-12-02',credit:90,debit:0},{_id:'k',account:'CGST',institution:'Other',activitydate:'2026-12-02',credit:900,debit:0}];
 let gl=report('gl',rows,journals).rows.find(r=>r.head==='CGST');assert.equal(gl.expected,90);assert.equal(gl.ledger,90);assert.equal(gl.status,'Matched movement');
 rows.push(rec('payment',{gstin,period:'2026-12',purpose:'Discharge',cgst:20}));gl=report('gl',rows,journals).rows.find(r=>r.head==='CGST');assert.equal(gl.expected,70);assert.equal(gl.status,'Movement mismatch');
});
test('all report definitions return valid arrays and never mutate source data',()=>{
 const records=[rec('books',m.normalize('books',base))],copy=JSON.stringify(records);
 for(const view of Object.keys(require('./indirectTaxContract').reports))assert(Array.isArray(report(view,records).rows),view);
 assert.equal(JSON.stringify(records),copy);
});
test('reclaim is bounded per tax head and by period, not future reversals',()=>{
 const source={period:'2026-01',igst:100};
 assert.throws(()=>m.validateAdjustments(source,[{period:'2026-02',action:'Reclaim',igst:10},{period:'2026-03',action:'Reversal',igst:20}]));
 assert.throws(()=>m.validateAdjustments(source,[{period:'2026-02',action:'Reversal',igst:101}]));
 assert.throws(()=>m.validateAdjustments(source,[{period:'2025-12',action:'Reversal',igst:1}]));
 assert.doesNotThrow(()=>m.validateAdjustments(source,[{period:'2026-02',action:'Reversal',igst:50},{period:'2026-03',action:'Reclaim',igst:25}]));
});
test('GL-only movements are not hidden when no GST book transactions exist',()=>{
 const rows=[rec('registration',{gstin,institution:'College',igstaccount:'IGST'})];
 const output=report('gl',rows,[{_id:'j',account:'IGST',institution:'College',activitydate:'2026-12-01',credit:200,debit:0}]).rows.find(r=>r.head==='IGST');
 assert.equal(output.expected,0);assert.equal(output.ledger,200);assert.equal(output.status,'Movement mismatch');
});
test('sales invoice line identity cannot be duplicated by changing the customer; 3B signed totals are preserved',()=>{
 const a=m.normalize('books',{...base,direction:'Sales'}),b={...a,partygstin:'29ABCDE1234F3Z3',party:'Other customer'};
 assert.equal(m.key('books',a),m.key('books',b));
 const summary=m.normalize('gstr3b',{gstin,period:'2026-12',section:'Outward',taxable:-100,igst:-18,cgst:0,sgst:0,cess:0});assert.equal(summary.igst,-18);
});

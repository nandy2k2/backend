const test=require('node:test'),assert=require('node:assert/strict');
const report=require('../services/feesTemplateReports');
const {definitions,collections,structures,filterRows,userSummary}=report;
const student={role:'Student',regno:'R1',name:'Student One',institution:'i1',admissionyear:'2025',academicyear:'2026',programcode:'P1',program:'Science',quota:'General'};
const context={users:[student,{role:'All',email:'staff@test',name:'Staff One'}],institutions:[{_id:'i1',institution:'College',shortname:'COL'}],programs:[{year:'2026',programcode:'P1',program:'Science',institution:'i1',level:'Under Graduate'}],semesters:[{semester:'1',description:'Sem-I'}],books:[{_id:'book',feebook:'Academic Book'}]};
const receipt={_id:'r1',regno:'R1',transactionid:'REC-1',paiddate:'2026-12-06T18:30:00Z',totalpaid:200,collectedby:'staff@test',paymode:'Cash',academicyear:'2026',items:[{program:'Science',programcode:'P1',semester:'1',academicyear:'2026',feeitem:'Tuition',feebook:'book',paidamount:200}]};
test('four schemas match the exact attached headers and counts',()=>{
 assert.deepEqual(Object.values(definitions['daily-user'].columns),['CollectedBy','CASH','CHEQUE','GrayQuest','NET BANKING','ONLINE PAYMENT','PROPELLED','Transfer','Total']);
 assert.deepEqual(Object.values(definitions['daily-student'].columns),['Collection Date','Enrollment No.','Student Name','Academic Year','Receipt Text','Receipt Amount','Institute Name','Course Name','Admission Type','Semester Name','Payment Type','Cheque No.','Cheque Date','Bank Name','Bank Book','BranchName','Receipt Status','Collection By','Remarks Office Use','Remarks Receipt']);
 assert.equal(Object.keys(definitions['admission-scholarship'].columns).length,16);
 assert.deepEqual(Object.values(definitions['admission-structure'].columns),['AdmissionYear','InstituteAlias','InstituteName','CourseName','ProgramLevelName','FeeDisplayText','AdmissionTypeName','SemesterSelection','Sem-I','Sem-II','Sem-III','Sem-IV','Sem-V','Sem-VI','Sem-VII','Sem-VIII','Total']);
});
test('collection rows are receipt based, not repeated per item, with scoped regno enrichment and saved bank snapshot',()=>{
 const rows=collections([{...receipt,items:[...receipt.items,{feeitem:'Library',paidamount:30}]}],[],{...context,metadata:[{transactionid:'REC-1',bankname:'Bank',chequedate:'2026-12-01',chequebranch:'Main',bookmastername:'Receipt Book'}]});
 assert.equal(rows.length,1);assert.equal(rows[0].totalpaid,200);assert.equal(rows[0].student,'Student One');assert.equal(rows[0].collectedbyname,'Staff One');assert.equal(rows[0].institution,'College');assert.equal(rows[0].bankname,'Bank');assert.equal(rows[0].bookmastername,'Receipt Book');assert.equal(rows[0].semestername,'Sem-I');assert.equal(rows[0].admissionyear,'2025');
});
test('only settled online payments are included and linked counter references are deduplicated by regno',()=>{
 const online=[{_id:'p1',regno:'R1',refno:'ON-1',paymentstatus:'Paid',paidamount:100,paiddate:receipt.paiddate},{_id:'p2',regno:'R2',refno:'REC-1',paymentstatus:'SUCCESS',paidamount:50},{_id:'p3',regno:'R1',refno:'REC-1',paymentstatus:'SUCCESS',paidamount:200},{_id:'p4',regno:'R1',refno:'fail',paymentstatus:'Failed',paidamount:999}];
 const rows=collections([receipt,receipt],online,context);assert.equal(rows.length,3);assert.equal(rows.reduce((sum,row)=>sum+row.netamount,0),350);assert.equal(rows.find(row=>row.transactionid==='ON-1').collectedbyname,'OnlineStudentPortal');assert.equal(rows.find(row=>row.transactionid==='ON-1').bankname,'');
});
test('cancelled receipts are visible only when requested and never inflate collection totals',()=>{
 const rows=collections([receipt,{...receipt,_id:'r2',transactionid:'REC-2',cancelled:true}],[],context);
 assert.equal(filterRows(rows,{},definitions['daily-student']).length,1);
 assert.equal(filterRows(rows,{receiptstatus:'All'},definitions['daily-student']).length,2);
 assert.equal(userSummary(rows)[0].total,200);assert.equal(rows[1].totalpaid,200);assert.equal(rows[1].netamount,0);
});
test('collection date bounds are IST instants and filters cannot match across different receipt items',()=>{
 const rows=collections([{...receipt,items:[{programcode:'P1',semester:'1',academicyear:'2026'},{programcode:'P2',semester:'2',academicyear:'2027'}]}],[],context);
 assert.equal(filterRows(rows,{from:'2026-12-07T00:00:00+05:30',to:'2026-12-07T23:59:59+05:30'},definitions['daily-student']).length,1);
 assert.equal(filterRows(rows,{year:'2027'},definitions['daily-student']).length,1);
 assert.equal(filterRows(rows,{filters:[{field:'programcode',values:['P1']},{field:'semester',values:['2']}]},definitions['daily-student']).length,0);
 assert.throws(()=>filterRows(rows,{filters:[{field:'colid',values:['99']}]},definitions['daily-student']));
 assert.throws(()=>filterRows(rows,{from:'bad'},definitions['daily-student']));
});
test('collector identities stay distinct, modes reconcile and unexpected modes remain visible',()=>{
 const rows=collections([receipt,{...receipt,transactionid:'2',paymode:'RTGS',collectedby:'other@test',collectedbyname:'Staff One'},{...receipt,transactionid:'3',paymode:'Voucher',totalpaid:12.34}],[],context),groups=userSummary(rows);
 assert.equal(groups.length,2);assert.equal(groups.reduce((sum,row)=>sum+Math.round(row.total*100),0),41234);assert.equal(groups.find(row=>row._id==='staff@test').Voucher,12.34);assert.equal(groups.find(row=>row._id==='other@test')['NET BANKING'],200);
});
const fee={_id:'f1',academicyear:'2026',program:'Science',programcode:'P1',semester:'1',quota:'General',feeeitem:'Tuition',feecategory:'Fees',amount:1000,gender:'All',classdate:'2026-12-01'};
test('configuration pivot retains all semesters including beyond VIII, without merging gender/quota variants',()=>{
 const rows=structures([fee,{...fee,_id:'f2',semester:'2',amount:1100},{...fee,_id:'f3',semester:'9',amount:900},{...fee,_id:'f4',gender:'Female',amount:500}],context);
 assert.equal(rows.length,2);assert.equal(rows[0].sem1,1000);assert.equal(rows[0].sem2,1100);assert.equal(rows[0].sem9,900);assert.equal(rows[0].total,3000);assert.equal(rows[0].institutionalias,'COL');assert.equal(rows[0].programlevel,'Under Graduate');assert.equal(rows[0].admissionyear,'2026');
});
test('unmapped/non-semester configurations remain in totals without inventing a semester',()=>{
 const [row]=structures([{...fee,semester:'Enroll Time',amount:300}],context);assert.equal(row.sem1,0);assert.equal(row.total,300);assert.equal(row.semesterselection,'Enroll Time');
});
test('scholarships filter by admission year independently of academic year and preserve percentage',()=>{
 const rows=[{_id:'a',admissionyear:'2025',academicyear:'2026',scholarshipamount:500,valuetype:'Percentage',percentage:10}];
 assert.equal(filterRows(rows,{year:'2025'},definitions['admission-scholarship']).length,1);assert.equal(filterRows(rows,{year:'2026'},definitions['admission-scholarship']).length,0);
});
test('database loads are institution scoped, exclude duplicate gateway events and expose extra modes before Total',async t=>{
 const scope=(model,rows)=>t.mock.method(require(`../Models/${model}`),'find',query=>{assert.equal(query.colid,42);return {select(){return this;},sort(){return this;},lean:async()=>rows};});
 scope('counterfee2transactionds',[receipt,{...receipt,transactionid:'REC-2',paymode:'Voucher',totalpaid:25}]);
 scope('studentonlinepaymentds',[{_id:'online1',regno:'R1',refno:'ON-1',paymentstatus:'Paid',paidamount:50,paiddate:receipt.paiddate}]);
 scope('icicipaymentds',[{_id:'gateway1',regno:'R1',refno:'GATEWAY',studentonlinepaymentid:'online1',status:'SUCCESS',paidamount:50}]);
 scope('counterFeeFormatds',[]);scope('user',context.users);scope('mprograms',context.programs);scope('academicmasterinstitutionds',context.institutions);scope('semestermasterds',context.semesters);scope('feebook',context.books);
 const data=await report.load('daily-user',42,{from:'2026-12-01',to:'2026-12-08'});
 assert.equal(data.details.length,3);assert.equal(data.rows.reduce((sum,row)=>sum+row.total,0),275);assert.equal(Object.keys(data.columns).at(-1),'total');assert.equal(data.columns.Voucher,'Voucher');
});
test('configuration date/semester filtering re-pivots only the selected source rows and keeps full-year selection',async t=>{
 const scope=(model,rows)=>t.mock.method(require(`../Models/${model}`),'find',query=>{assert.equal(query.colid,42);return {select(){return this;},sort(){return this;},lean:async()=>rows};});
 scope('fees',[fee,{...fee,_id:'f2',semester:'2',amount:2000,classdate:'2027-01-01'}]);scope('user',[]);scope('mprograms',context.programs);scope('academicmasterinstitutionds',context.institutions);scope('semestermasterds',context.semesters);scope('feebook',[]);
 const data=await report.load('admission-structure',42,{year:'2026',filters:[{field:'semester',values:['2']}]});
 assert.equal(data.rows.length,1);assert.equal(data.rows[0].sem1,0);assert.equal(data.rows[0].sem2,2000);assert.equal(data.rows[0].total,2000);
 const dated=await report.load('admission-structure',42,{year:'2026',from:'2026-12-01',to:'2026-12-31'});assert.equal(dated.rows[0].total,1000);
});

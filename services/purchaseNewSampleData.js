const crypto = require('node:crypto');
const ROLES = ['requester', 'store1', 'store2', 'department1', 'department2', 'institution1', 'institution2', 'officer', 'rfp1', 'rfp2', 'po1', 'po2', 'finance1', 'finance2', 'quality', 'payer'];
const ROUTES = { Store: '/purchasenewstoreapproval', Department: '/purchasenewdepartmentapproval', Institution: '/purchasenewinstitutionapproval', RFP: '/purchasenewrfpapproval', PurchaseOrder: '/purchasenewpoapproval', FinancePayment: '/purchasenewinvoiceapproval' };
const SCENARIOS = [
 ['Draft indent', 'indent', 'Draft', 0], ['Store approval level 1', 'indent', 'Store', 1], ['Store approval level 2', 'indent', 'Store', 2], ['Department approval level 1', 'indent', 'Department', 1], ['Department approval level 2', 'indent', 'Department', 2], ['Institution approval level 1', 'indent', 'Institution', 1], ['Institution approval level 2', 'indent', 'Institution', 2], ['Rejected indent', 'indent', 'Rejected', 0], ['Approved indent ready for RFP', 'indent', 'Approved', 0],
 ['RFP approval level 1', 'rfp', 'RFP', 1], ['RFP approval level 2', 'rfp', 'RFP', 2], ['Rejected RFP', 'rfp', 'Rejected', 0], ['Approved RFP awaiting vendor bids', 'bids', 'Approved', 0], ['Vendor comparison ready', 'comparison', 'Approved', 0],
 ['PO approval level 1', 'po', 'PurchaseOrder', 1], ['PO approval level 2', 'po', 'PurchaseOrder', 2], ['Rejected PO', 'po', 'Rejected', 0], ['Approved PO awaiting delivery', 'delivery', 'Approved', 0], ['Delivery awaiting QC', 'qc', 'Scheduled', 0], ['Partially checked delivery', 'partial', 'Partially Checked', 0], ['QC accepted and returned quantities', 'accepted', 'Quality Checked', 0],
 ['Invoice approval level 1', 'invoice', 'FinancePayment', 1], ['Invoice approval level 2', 'invoice', 'FinancePayment', 2], ['Rejected invoice', 'invoice', 'Rejected', 0], ['Approved invoice awaiting payment voucher', 'payment', 'Approved', 0], ['Payment voucher approval level 1', 'voucher', 'FinancePayment', 1], ['Payment voucher approval level 2', 'voucher', 'FinancePayment', 2], ['Paid invoice (simulated)', 'paid', 'Paid', 0]
];
function input(body) {
  const label = String(body.label || '').trim(), academicyear = String(body.academicyear || '').trim();
  if (!label || label.length > 80 || !academicyear || academicyear.length > 40) throw Error('Enter a batch label and academic year');
  if (!/^[a-zA-Z0-9-]{16,100}$/.test(body.requestkey || '')) throw Error('Invalid creation key');
  const actors = Object.fromEntries(ROLES.map(key => { if (!/^[a-f\d]{24}$/i.test(body.actors?.[key] || '')) throw Error(`Select an existing user for ${key}`); return [key, body.actors[key]]; }));
  return { label, academicyear, requestkey: body.requestkey, actors, fingerprint: crypto.createHash('sha256').update(JSON.stringify({ label, academicyear, actors })).digest('hex') };
}
function workflows(actors) {
  return Object.fromEntries(['Store', 'Department', 'Institution', 'RFP', 'PurchaseOrder', 'FinancePayment'].map(kind => {
    const prefix = { Store: 'store', Department: 'department', Institution: 'institution', RFP: 'rfp', PurchaseOrder: 'po', FinancePayment: 'finance' }[kind];
    return [kind, [1, 2].map(level => ({ level, approverrole: actors[`${prefix}${level}`].role, approvername: actors[`${prefix}${level}`].name, approveremail: actors[`${prefix}${level}`].email, active: 'Yes' }))];
  }));
}
const state = (stage, level) => ({ stage, currentlevel: level, status: level ? `${stage} Pending Level ${level}` : stage, ...(stage === 'Approved' ? { approvedat: new Date() } : {}) });
function guide(actors, prefix) {
  const steps = [
   ['requester', '/purchasenewindent', 'Open the seeded Draft indent', `Find ${prefix}, edit the draft quantity/description if needed, save and submit. Reuse the seeded draft to retain its batch-only approval route. A new independently created indent uses normal tenant workflows.`],
   ['store1', ROUTES.Store, 'Store approvals', 'The separate Store pending scenarios use level 1 then level 2. Complete level 1 and log in as the level-2 actor. Store-origin indents finish approval here; the existing engine does not automatically send these to Department.'],
   ['store1', '/purchasenewassignedstoreindents', 'Optional stock issue and shortage exercise', 'Select the DUMMY store and an approved sample indent. A linked inventory store with 100 opening sample units is included. Issue stock through the normal allotment action. To demonstrate shortage, change the seeded Draft quantity to 150 before submitting/approving it, then generate the computed shortage PR. That optional action creates a normal Purchase 2 shortage PR; the generator itself does not create or send one. Do not issue and procure the same sample requirement twice.'],
   ['department1', ROUTES.Department, 'Department and institution approvals', 'Department pending scenarios go through levels 1 and 2, then Institution levels 1 and 2. Log in as each assigned actor shown in the route table. Rejected records are examples; they are not pending queue items.'],
   ['officer', '/purchasenewofficerworkbench', 'Create an RFP', 'Select the Approved indent ready for RFP. Do not mix sample batches or live indents. Review item details and terms, then create the RFP. Its sample-only RFP approval route is carried forward.'],
   ['rfp1', ROUTES.RFP, 'Approve the RFP', 'Approve level 1, then use the RFP level-2 login and approve again. A separate RFP is already pending at level 2 for a short demonstration.'],
   ['officer', '/purchasenewrfpvendorassignment', 'Assign vendors', 'Choose the Approved RFP awaiting vendor bids. Two newly created sample vendors are already assigned; use their separate Vendor Login credentials. No User accounts were created for them.'],
   ['vendor', '/purchase-new-vendor-login', 'Submit vendor quotations', 'Enter the displayed institution colid, sample vendor username and password. Open assigned RFPs, enter item rates/GST and submit. The comparison-ready scenario already has two complete quotations.'],
   ['officer', '/purchasenewvendorcomparison', 'Compare bids and create PO', 'Choose the Vendor comparison ready RFP, compare the two bidders, select a submission and generate a PO. The PO retains the batch-only approval route.'],
   ['po1', ROUTES.PurchaseOrder, 'Approve the PO', 'Approve with PO level 1, then PO level 2. Use the seeded pending-level-2 PO to demonstrate an in-flight handoff.'],
   ['vendor', '/purchase-new-vendor-deliveries', 'Schedule delivery', 'Log in as the awarded sample vendor and choose Approved PO awaiting delivery. Add an item delivery schedule. Separate scenarios demonstrate scheduled, partial and accepted/returned quantities.'],
   ['quality', '/purchasenewquality', 'Record QC and GRN details', 'Find Delivery awaiting QC, enter accepted/returned quantities within the delivery quantity and save. Blockchain buttons are optional live actions; the generator does not call them.'],
   ['vendor', '/purchase-new-vendor-invoices', 'Create invoice for accepted goods', 'Use the awarded vendor login. Select a PO with accepted delivery quantities; invoice only accepted quantities not already invoiced. Pending and approved invoice scenarios are already available.'],
   ['finance1', ROUTES.FinancePayment, 'Approve invoice', 'Approve FinancePayment level 1 then level 2. The invoice becomes Approved, not paid. Sample invoice dates are 45 days old for aging demonstrations.'],
   ['payer', '/purchasenewinvoicepayment', 'Create payment voucher', 'Open Approved invoice awaiting payment voucher. Enter sample payment mode, reference and amount, then submit. This starts FinancePayment approval again. No bank transfer is performed by the sample generator.'],
   ['finance1', ROUTES.FinancePayment, 'Approve payment voucher', 'Approve level 1 then level 2. The existing workflow marks the voucher and invoice Paid. The Paid invoice (simulated) scenario already demonstrates the final state.'],
   ['payer', '/purchasenewinvoiceaging', 'Review aging, status and audit', 'Filter by the DUMMY prefix. Review invoice aging/status and indent audit history. Sample rows are real module records and appear in normal lists/reports; use a test institution. They are not automatically deleted.']
  ];
  return steps.map(([actor, path, title, instructions], i) => ({ step: i + 1, actor, path, title, instructions, login: actors[actor]?.email || 'Sample vendor credentials', name: actors[actor]?.name || 'Sample vendor' }));
}
async function seed({ models, session, batch, actors, administrator }) {
  const records = [], scenarios = [], prefix = `DUMMY-${batch._id}`, colid = batch.colid, sampleworkflow = workflows(actors), marker = { samplebatchid: String(batch._id), sampleworkflow };
  const base = { colid }, department = actors.requester.department || `${prefix} department`, category = `${prefix} Supplies`, store = `${prefix} Store`, item = `${prefix} Office supplies`, now = new Date();
  async function add(kind, data, scenario = 'Setup', route = '') {
    const [row] = await models[kind].create([{ ...base, ...data }], { session });
    records.push({ kind, id: String(row._id), label: row.title || row.poid || row.invoiceid || row.rfpid || row.companyname || row.item || row.store || row.category || row.action || kind, status: row.status || row.active || '', scenario, route });
    return row;
  }
  await add('Category', { category, type: 'Consumable', active: 'Yes', description: 'Synthetic training category', user: administrator.email }, 'Setup', '/newbudgetcategory');
  const budget = await add('Budget', { academicyear: batch.academicyear, department, category, categorytype: 'Consumable', item, amount: 1000000, utilized: 0, remaining: 1000000, status: 'Approved', stage: 'Approved', submittedby: actors.requester.email, submittedbyname: actors.requester.name, remarks: prefix, approvedat: now }, 'Setup', '/newbudgetentry');
  await add('Store', { store, description: 'DUMMY training stock only', status: 'Active', user: administrator.email }, 'Setup', '/purchasenewstores');
  const institution = await add('Institution', { institution: `${prefix} Training unit`, institutioncode: prefix, shortname: `DM${String(batch._id).slice(-8).toUpperCase()}`, description: 'DUMMY unit for the sample inventory bridge only', user: administrator.email }, 'Setup', '/academic-master-institutions');
  const inventoryStore = await add('InventoryStore', { name: prefix, user: administrator.email, storename: store, storemanager: actors.store1.name, departmentname: department, institutionid: institution._id, unitname: `${prefix} Training unit`, location: 'DUMMY location', address: 'Training only - not a real delivery address' }, 'Setup', '/purchase2/storemasterds2');
  await add('Stock', { name: prefix, user: administrator.email, storeid: String(inventoryStore._id), storename: store, itemname: item, itemcode: `${prefix}-ITEM`, category, unit: 'Nos', quantity: 100, status: 'Active', type: 'Opening sample stock' }, 'Setup', '/purchase2-store-item-user');
  await add('Item', { store, category, categorytype: 'Consumable', item, description: prefix, approximateprice: 100, quantityavailable: 100, unit: 'Nos', status: 'Active', user: administrator.email }, 'Setup', '/purchasenewitemmaster');
  for (const u of new Map(Object.values(actors).map(u => [String(u._id), u])).values()) await add('StoreUser', { store, username: u.name, useremail: u.email, role: u.role, status: 'Active', user: administrator.email }, 'Setup', '/purchasenewstoreusers');
  await add('Officer', { category, categorytype: 'Consumable', officername: actors.officer.name, officeremail: actors.officer.email, active: 'Yes', user: administrator.email }, 'Setup', '/purchasenewcategoryofficer');
  const vendors = [];
  for (let i = 1; i <= 2; i++) vendors.push(await add('Vendor', { companyname: `${prefix} Vendor ${i}`, username: `${prefix.toLowerCase()}-vendor${i}`, password: crypto.randomBytes(12).toString('base64url'), contactemail: `vendor${i}@example.invalid`, contactperson: `Training contact ${i}`, address: 'Sample address - not for orders', status: 'Active', remarks: 'DUMMY: do not send real communications', createdby: administrator.email }, 'Setup', '/purchasenewvendor'));
  let approvedIndents = 0;
  const history = (stage, level = 0) => [{ action: 'Seeded demonstration state', stage, level, username: administrator.name, useremail: administrator.email, role: administrator.role, comments: 'Synthetic starting state, not an actual approval or payment', time: now }];
  for (let i = 0; i < SCENARIOS.length; i++) {
    const [scenario, phase, stage, level] = SCENARIOS[i], suffix = String(i + 1).padStart(2, '0');
    const indentState = phase === 'indent' ? state(stage, level) : state('Approved', 0);
    if (indentState.stage === 'Approved') approvedIndents++;
    const indent = await add('Indent', { ...marker, department, store, category, categorytype: 'Consumable', item, description: `${prefix} / ${scenario}`, quantity: 10, approxprice: 100, approximatevalue: 100, approximatetotalcost: 1000, ...indentState, submittedby: actors.requester.email, submittedbyname: actors.requester.name, submittedrole: actors.requester.role, history: history(indentState.stage, indentState.currentlevel) }, scenario, phase === 'indent' ? ROUTES[stage] || '/purchasenewindenthistory' : '/purchasenewindenthistory');
    await add('Audit', { indentid: indent._id, department, store, category, item, action: 'Sample seed', status: indent.status, stage: indent.stage, level: indent.currentlevel, comments: `${prefix}: ${scenario}. Synthetic starting state.`, useremail: administrator.email, username: administrator.name, role: administrator.role, newdata: { samplebatchid: marker.samplebatchid, scenario } }, scenario, '/purchasenewindentauditlog');
    let current = indent, route = ROUTES[stage] || '/purchasenewindenthistory', assigned = phase === 'indent' && level ? sampleworkflow[stage][level - 1].approveremail : actors.requester.email;
    if (phase !== 'indent') {
      const rfpState = phase === 'rfp' ? state(stage, level) : state('Approved', 0);
      const rfp = await add('RFP', { ...marker, rfpid: `${prefix}-RFP-${suffix}`, title: `${prefix} ${scenario}`, category, categorytype: 'Consumable', officername: actors.officer.name, officeremail: actors.officer.email, indentids: [indent._id], items: [{ indentid: indent._id, department, requestedby: actors.requester.email, requestedbyname: actors.requester.name, item, description: prefix, quantity: 10, approximatevalue: 100, approximatetotalcost: 1000 }], startdatetime: new Date(now - 86400000), enddatetime: new Date(+now + 30 * 86400000), paymentterms: 'Pay after accepted delivery', deliveryterms: 'Sample store only', terms: 'DUMMY - no real procurement', createdby: actors.officer.email, createdbyname: actors.officer.name, ...rfpState, history: history(rfpState.stage, rfpState.currentlevel) }, scenario, phase === 'rfp' ? ROUTES.RFP : '/purchasenewvendorcomparison');
      await models.Indent.updateOne({ _id: indent._id, colid }, { $set: { rfpid: rfp.rfpid, procurementstatus: 'RFP Created' } }, { session });
      current = rfp; route = phase === 'rfp' ? ROUTES.RFP : '/purchasenewrfpvendorassignment'; assigned = phase === 'rfp' && level ? sampleworkflow.RFP[level - 1].approveremail : actors.officer.email;
      const submissions = [];
      if (rfpState.status === 'Approved') for (let v = 0; v < vendors.length; v++) {
        const vendor = vendors[v];
        await add('Assignment', { rfp: rfp._id, rfpid: rfp.rfpid, rfptitle: rfp.title, vendor: vendor._id, vendorname: vendor.companyname, vendorusername: vendor.username, vendoremail: vendor.contactemail, status: 'Assigned', assignedby: actors.officer.email, remarks: prefix }, scenario, '/purchasenewrfpvendorassignment');
        if (phase !== 'bids') {
          const unitprice = v ? 105 : 100, subtotal = 10 * unitprice, gsttotal = subtotal * 0.18;
          submissions.push(await add('Submission', { rfp: rfp._id, rfpid: rfp.rfpid, rfptitle: rfp.title, vendor: vendor._id, vendorname: vendor.companyname, vendorusername: vendor.username, vendoremail: vendor.contactemail, items: [{ rfpitemindex: 0, item, description: prefix, quantity: 10, unitprice, gstpercent: 18, gstamount: gsttotal, total: subtotal + gsttotal }], subtotal, gsttotal, grandtotal: subtotal + gsttotal, status: 'Submitted', editable: 'No', technicalbid: 'Sample compliant quote', financialremarks: prefix }, scenario, '/purchasenewvendorcomparison'));
        }
      }
      if (phase === 'comparison') route = '/purchasenewvendorcomparison';
      if (!['rfp', 'bids', 'comparison'].includes(phase)) {
        const vendor = vendors[0], submission = submissions[0], poState = phase === 'po' ? state(stage, level) : state('Approved', 0);
        const po = await add('PO', { ...marker, poid: `${prefix}-PO-${suffix}`, title: `${prefix} ${scenario}`, rfp: rfp._id, rfpid: rfp.rfpid, rfptitle: rfp.title, submission: submission._id, vendor: vendor._id, vendorname: vendor.companyname, vendorusername: vendor.username, vendoremail: vendor.contactemail, items: submission.items, subtotal: 1000, gsttotal: 180, grandtotal: 1180, paymentterms: 'Sample payment only', deliveryterms: store, generalterms: 'DUMMY - not a real purchase order', createdby: actors.officer.email, createdbyname: actors.officer.name, ...poState, history: history(poState.stage, poState.currentlevel) }, scenario, phase === 'po' ? ROUTES.PurchaseOrder : '/purchasenewapprovedpo');
        current = po; route = phase === 'po' ? ROUTES.PurchaseOrder : '/purchase-new-vendor-deliveries'; assigned = phase === 'po' && level ? sampleworkflow.PurchaseOrder[level - 1].approveremail : vendor.username;
        if (!['po', 'delivery'].includes(phase)) {
          const accepted = phase === 'qc' ? 0 : phase === 'partial' ? 4 : phase === 'accepted' ? 8 : 10;
          const delivery = await add('Delivery', { po: po._id, poid: po.poid, vendor: vendor._id, vendorname: vendor.companyname, vendorusername: vendor.username, itemindex: 0, item, quantity: 10, acceptedquantity: accepted, returnedquantity: phase === 'accepted' ? 2 : 0, status: phase === 'qc' ? 'Scheduled' : phase === 'partial' ? 'Partially Checked' : 'Quality Checked', deliverydatetime: now, vehicledetails: 'DUMMY vehicle', remarks: prefix, qualityremarks: 'Synthetic QC example' }, scenario, '/purchasenewquality');
          current = delivery; route = '/purchasenewquality'; assigned = actors.quality.email;
          if (!['qc', 'partial', 'accepted'].includes(phase)) {
            const invoiceState = phase === 'invoice' || phase === 'voucher' ? state(stage, level) : state(phase === 'paid' ? 'Paid' : 'Approved', 0);
            const invoice = await add('Invoice', { ...marker, invoiceid: `${prefix}-INV-${suffix}`, invoiceno: `${prefix}-${suffix}`, invoicedate: new Date(+now - 45 * 86400000), po: po._id, poid: po.poid, vendor: vendor._id, vendorname: vendor.companyname, vendorusername: vendor.username, items: [{ itemindex: 0, item, quantity: 10, unitprice: 100, gstpercent: 18, gstamount: 180, total: 1180 }], subtotal: 1000, gsttotal: 180, grandtotal: 1180, remarks: `${prefix}: synthetic invoice`, ...invoiceState, ...(phase === 'voucher' || phase === 'paid' ? { paymentvoucherid: `${prefix}-PV-${suffix}`, paymentvoucherdate: now, paymentvoucherstatus: phase === 'paid' ? 'Approved' : 'Pending', paymentstatus: phase === 'paid' ? 'Paid' : 'Voucher Pending', paymentmode: 'NEFT', paidamount: 1180, paymentdate: now, paymentrefno: `${prefix}-SIMULATED`, paymentremarks: 'Simulation only - no payment executed' } : {}), history: history(invoiceState.stage, invoiceState.currentlevel) }, scenario, phase === 'invoice' || phase === 'voucher' ? ROUTES.FinancePayment : '/purchasenewinvoicepayment');
            current = invoice; route = phase === 'invoice' || phase === 'voucher' ? ROUTES.FinancePayment : phase === 'paid' ? '/purchasenewinvoicestatus' : '/purchasenewinvoicepayment'; assigned = level ? sampleworkflow.FinancePayment[level - 1].approveremail : actors.payer.email;
          }
        }
      }
    }
    scenarios.push({ _id: `${i + 1}`, scenario, kind: records.findLast(r => r.id === String(current._id))?.kind, id: String(current._id), reference: current.invoiceid || current.poid || current.rfpid || current.description || current.item, status: current.status, stage: current.stage || current.status, level: current.currentlevel || 0, assigned, route });
  }
  await models.Budget.updateOne({ _id: budget._id, colid }, { $set: { utilized: approvedIndents * 1000, remaining: 1000000 - approvedIndents * 1000 } }, { session });
  return { records, scenarios, vendorids: vendors.map(v => String(v._id)), prefix, walkthrough: guide(actors, prefix) };
}
module.exports = { ROLES, ROUTES, SCENARIOS, input, workflows, state, guide, seed };

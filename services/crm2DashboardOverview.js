const { Delivery } = require('../Models/crm2campaignds');
const BulkEmailLog = require('../Models/bulkemaillogds');
const Application = require('../Models/admissionapplicationdynamic');
const { isPaid, isSubmitted, isAttempted, isUnpaid } = require('./crm2ApplicationMetrics');
const text = value => String(value ?? '').trim();
const lower = value => text(value).toLowerCase();
function leadFunnel(leads, applications) {
  const byId = new Map(leads.map(lead => [String(lead._id), lead]));
  const byEmail = new Map();
  leads.forEach(lead => {
    const email = lower(lead.email);
    if (email) byEmail.set(email, byEmail.has(email) ? null : String(lead._id));
  });
  const started = new Set(), submitted = new Set(), paid = new Set(), enrolled = new Set();
  let unmatchedApplications = 0;
  applications.forEach(row => {
    const id = row.crmleadid ? String(row.crmleadid) : byEmail.get(lower(row.email));
    if (!id || !byId.has(id)) { unmatchedApplications++; return; }
    started.add(id);
    const enrollment = /^enrolled$/i.test(text(row.enrollmentstatus)), payment = isPaid(row);
    if (isSubmitted(row)) submitted.add(id);
    if (payment) paid.add(id);
    if (enrollment) enrolled.add(id);
  });
  const stages = [['leads', 'Total leads', new Set(byId.keys())], ['started', 'Applications started', started], ['submitted', 'Applications Submitted', submitted], ['paid', 'Applications paid', paid], ['enrolled', 'Enrolled', enrolled]].map(([key, label, ids]) => ({ key, label, value: ids.size, leadids: [...ids] }));
  return { stages, unmatchedApplications, enrolledWithoutPayment: [...enrolled].filter(id => !paid.has(id)).length };
}
function programSummary(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = row.programcode ? `code:${row.programcode}` : `name:${row.program || ''}`;
    const group = groups.get(key) || { id: key, program: row.program || 'Not recorded', programcode: row.programcode || '', label: `${row.program || 'Not recorded'}${row.programcode ? ` (${row.programcode})` : ''}`, total: 0 };
    group.total++; groups.set(key, group);
  }
  return [...groups.values()].sort((a,b) => b.total - a.total || a.label.localeCompare(b.label));
}
function paymentMode(details) {
  const objects = [details, details?.payment, details?.transaction, details?.data, details?.payment_method];
  for (const item of objects) {
    if (!item || typeof item !== 'object') continue;
    const value = item.paymode || item.payMode || item.paymentmode || item.paymentMode || item.payment_mode || item.mode || item.payment_method || item.paymentMethod || item.PaymentMode || item.PayMode;
    if (typeof value === 'string' && text(value)) {
      const mode = lower(value).replace(/[ _-]/g, '');
      if (['cc', 'creditcard'].includes(mode)) return 'Credit card';
      if (['dc', 'debitcard'].includes(mode)) return 'Debit card';
      if (['nb', 'netbanking', 'netbank'].includes(mode)) return 'Net banking';
      if (['upi', 'cash', 'cheque', 'card', 'wallet', 'neft', 'rtgs'].includes(mode)) return { upi: 'UPI', cash: 'Cash', cheque: 'Cheque', card: 'Card', wallet: 'Wallet', neft: 'NEFT', rtgs: 'RTGS' }[mode];
      return text(value);
    }
    if (item === details?.payment_method) {
      if (item.upi) return 'UPI'; if (item.card) return 'Card'; if (item.netbanking) return 'Net banking';
    }
  }
  return 'Not recorded';
}
function summarize(leads, deliveries, applications) {
  const records = new Map();
  for (const row of deliveries) {
    const key = row.lead ? `id:${row.lead}` : row.recipientid ? `id:${row.recipientid}` : '';
    const email = lower(row.address || row.recipientemail);
    for (const match of [key, email && `email:${email}`].filter(Boolean)) {
      const record = records.get(match) || { sent: 0, opened: false, lastOpened: null };
      record.sent++;
      if (row.openedat || row.opened === 'Yes') record.opened = true;
      if (row.openedat && (!record.lastOpened || new Date(row.openedat) > new Date(record.lastOpened))) record.lastOpened = row.openedat;
      records.set(match, record);
    }
  }
  const leadVerification = { total: leads.length, verified: 0, unverified: 0, noRecords: 0 };
  const enriched = leads.map(lead => {
    const byId = records.get(`id:${lead._id}`), byEmail = records.get(`email:${lower(lead.email)}`);
    const opened = byId?.opened || byEmail?.opened;
    const verificationstatus = opened ? 'Verified' : byId || byEmail ? 'Unverified' : 'No records';
    leadVerification[opened ? 'verified' : byId || byEmail ? 'unverified' : 'noRecords']++;
    const dates = [byId?.lastOpened, byEmail?.lastOpened].filter(Boolean).sort((a,b) => new Date(b) - new Date(a));
    return { ...lead, verificationstatus, emailopenedat: dates[0] || null };
  });
  const applicationRows = applications.map(row => ({
    _id: row._id, crmleadid: row.crmleadid, name: row.name, email: row.email, phone: row.phone, regno: row.regno || '',
    applicationid: row.applicationid, applicationnumber: row.applicationnumber, formid: row.formid,
    academicyear: row.academicyear, program: row.programapplied, programcode: row.programcode,
    paymentstatus: row.paymentstatus, paidamount: Number(row.paidamount || 0), paiddate: row.paiddate,
    paymentrefno: row.paymentrefno, paymentmode: paymentMode(row.paymentdetails),
    applicationfeeamount: Number(row.applicationfeeamount || 0), enrollmentstatus: row.enrollmentstatus || '',
    paymentattempt: isAttempted(row) ? 'Initiated' : 'Not initiated'
  }));
  const paidApplications = applicationRows.filter((_, index) => isPaid(applications[index]));
  const unpaidApplications = applicationRows.filter((row, index) => isUnpaid(applications[index]));
  const enrollments = applicationRows.filter(row => /^enrolled$/i.test(text(row.enrollmentstatus)));
  const modes = new Map();
  paidApplications.forEach(row => { const mode = modes.get(row.paymentmode) || { label: row.paymentmode, total: 0, amount: 0 }; mode.total++; mode.amount += row.paidamount; modes.set(mode.label, mode); });
  return { leads: enriched, leadVerification, paidApplications, applicationPaymentModes: [...modes.values()].sort((a,b) => b.total - a.total || a.label.localeCompare(b.label)),
    unpaidApplications, unpaidSummary: { total: unpaidApplications.length, initiated: unpaidApplications.filter(row => row.paymentattempt === 'Initiated').length, notInitiated: unpaidApplications.filter(row => row.paymentattempt === 'Not initiated').length },
    enrollments, enrollmentPrograms: programSummary(enrollments), leadFunnel: leadFunnel(leads, applications) };
}
async function loadOverview(colid, year, leads) {
  const ids = leads.map(lead => lead._id), emails = [...new Set(leads.map(lead => lower(lead.email)).filter(Boolean))];
  const [campaign, bulk, applications] = await Promise.all([
    ids.length ? Delivery.find({ colid, mode: /^email$/i, status: /^sent$/i, $or: [{ lead: { $in: ids } }, { address: { $in: emails } }] }).select('lead address openedat').lean() : [],
    ids.length ? BulkEmailLog.find({ colid, module: 'CRM', status: /^sent$/i, $or: [{ recipientid: { $in: ids.map(String) } }, { recipientemail: { $in: emails } }] }).select('recipientid recipientemail opened openedat').lean() : [],
    Application.find({ colid, academicyear: year }).select('crmleadid name email phone regno applicationid applicationnumber formid academicyear programapplied programcode applicationstatus paymentstatus paidamount paiddate paymentrefno paymentdetails applicationfeeamount enrollmentstatus').lean()
  ]);
  return summarize(leads, [...campaign, ...bulk], applications);
}
module.exports = { loadOverview, summarize, paymentMode };

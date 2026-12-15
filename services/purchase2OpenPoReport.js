const { calculatePoLine, roundMoney } = require('../utils/purchase2Amounts');
const text = v => typeof v === 'string' ? v.trim() : '';
const lower = v => text(v).toLowerCase();
const numeric = v => ['number', 'string'].includes(typeof v) && String(v).trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null;
const sum = values => roundMoney(values.reduce((n, v) => n + (v ?? 0), 0));
const closed = new Set(['rejected', 'reject', 'cancelled', 'canceled', 'closed', 'completed', 'complete', 'delivered & inspected', 'fully received']);
const approvalRejected = new Set(['rejected', 'reject', 'cancelled', 'canceled']);
const date = v => {
  if (!v) return null;
  const value = /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? v + 'T00:00:00+05:30' : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(String(v)) ? v + 'Z' : v;
  const d = new Date(value); return Number.isFinite(+d) ? d : null;
};
const day = d => new Date(+d + 19800000).toISOString().slice(0, 10);
const age = (start, now) => start ? Math.max(0, Math.round((+new Date(day(now)) - +new Date(day(start))) / 86400000)) : null;
const approved = h => {
  const finalApproval = ['approved', 'completed', 'complete'].includes(lower(h.approvalStatus));
  return !closed.has(lower(h.postatus)) && !approvalRejected.has(lower(h.approvalStatus)) && !(/^(draft|submitted|pending(?: approval| step.*)?)$/.test(lower(h.postatus)) && !finalApproval) && (lower(h.postatus) === 'approved' || finalApproval || !!date(h.approvedtime));
};
const by = (rows, key) => { const map = new Map(); for (const r of rows) { const k = text(r[key]); if (!map.has(k)) map.set(k, []); map.get(k).push(r); } return map; };
function indexData(data) {
  return { ...data, index: {
    ...Object.fromEntries(['items', 'qcs', 'legacyQcs', 'grns', 'grnItems', 'pos', 'approvals'].map(f => [f, by(data[f] || [], 'poid')])),
    qcItems: by(data.qcItems || [], 'qcno'),
    qcHeaders: by(data.qcs || [], 'qcno'),
    storeIds: new Map((data.stores || []).flatMap(s => [[String(s._id), s], ...(s.legacystoreid ? [[String(s.legacystoreid), s]] : [])])),
    storeNames: new Map((data.stores || []).filter(s => text(s.storename)).map(s => [lower(s.storename), s])),
    institutions: new Map((data.institutions || []).map(i => [String(i._id), i])),
    users: new Map((data.users || []).flatMap(u => [[lower(u.email), u], [String(u._id), u]])),
    vendors: new Map((data.vendors || []).map(v => [String(v._id), v]))
  } };
}
const firstNumber = (row, fields) => fields.map(k => numeric(row[k])).find(v => v !== null && v >= 0) ?? null;
function lineValue(line) {
  const rate = firstNumber(line, ['price', 'rate', 'unitprice', 'unitPrice', 'estimatedprice']);
  if (rate !== null) { const calculated = calculatePoLine({ ...line, price: rate }); if (!calculated.calculationerror) return { ...calculated, amount: calculated.total, source: 'Calculated line value' }; }
  return { ...line, amount: firstNumber(line, ['grandtotal', 'total']), source: 'Stored line total' };
}
function receiptState(lines, data, poid) {
  const accepted = new Map(), received = new Map(), rejected = new Map(), warnings = [];
  const find = item => {
    for (const field of ['itemid', 'itemcode', 'itemname']) {
      if (!text(item[field])) continue;
      const matches = lines.filter(l => lower(String(l[field] || '')) === lower(String(item[field])));
      if (matches.length === 1) return matches[0];
      if (matches.length > 1) { warnings.push('Receipt item matches multiple PO lines; verify item allocation'); return null; }
    }
    warnings.push('Receipt item cannot be matched to a PO line'); return null;
  };
  const add = (map, id, value) => map.set(id, (map.get(id) || 0) + Math.max(0, numeric(value) || 0));
  const seenGrns = new Set();
  const qcHeaders = (data.qcs || []).filter(h => text(h.poid) === poid && ['qc done', 'grn created', 'approved', 'completed'].includes(lower(h.status)));
  const qcItems = by(data.qcItems || [], 'qcno');
  for (const h of qcHeaders) {
    if (h.grnno) seenGrns.add(text(h.grnno));
    for (const item of qcItems.get(text(h.qcno)) || []) {
      if (item.poid && text(item.poid) !== poid) continue;
      const line = find(item); if (!line) continue;
      add(accepted, String(line._id), item.approvedquantity); add(rejected, String(line._id), item.rejectedquantity);
      add(received, String(line._id), item.receivedquantity ?? item.gatepassquantity);
    }
  }
  for (const h of (data.legacyQcs || []).filter(h => text(h.poid) === poid && ['accepted', 'partially rejected', 'fully rejected'].includes(lower(h.status)))) {
    if (h.grnNo && seenGrns.has(text(h.grnNo))) continue;
    if (h.grnNo) seenGrns.add(text(h.grnNo));
    for (const item of h.items || []) { const line = find(item); if (!line) continue; add(accepted, String(line._id), item.acceptedQuantity); add(rejected, String(line._id), item.rejectedQuantity); add(received, String(line._id), item.grnQuantity ?? item.deliveredQuantity); }
  }
  const grns = new Set((data.grns || []).filter(h => text(h.poid) === poid && !approvalRejected.has(lower(h.status))).map(h => text(h.grnNo || h.grnno)));
  for (const h of (data.grns || []).filter(h => text(h.poid) === poid && !seenGrns.has(text(h.grnNo || h.grnno)) && !approvalRejected.has(lower(h.status)))) {
    for (const item of h.items || []) { const line = find(item); if (line) add(received, String(line._id), item.grnQuantity ?? item.deliveredQuantity); }
  }
  for (const item of (data.grnItems || []).filter(i => text(i.poid) === poid && grns.has(text(i.grnno)) && !seenGrns.has(text(i.grnno)))) {
    const line = find(item); if (!line) continue;
    add(accepted, String(line._id), item.acceptedquantity); add(rejected, String(line._id), item.rejectedquantity);
    add(received, String(line._id), (numeric(item.acceptedquantity) || 0) + (numeric(item.rejectedquantity) || 0));
  }
  return { accepted, received, rejected, warnings };
}
function evaluate(header, data, now = new Date()) {
  if (!data.index) data = indexData(data);
  const poid = text(header.poid), raw = data.index.items.get(poid) || [], warnings = [];
  if (!poid) warnings.push('PO number is missing');
  if ((data.index.pos.get(poid) || []).length > 1) warnings.push('Duplicate PO number; item ownership is ambiguous');
  if (!raw.length) warnings.push('No PO items recorded');
  const qcs = data.index.qcs.get(poid) || [];
  if (qcs.some(q => (data.index.qcHeaders.get(text(q.qcno)) || []).length > 1)) warnings.push('Duplicate quality-check reference; verify receipt allocation');
  const receiptData = { qcs, qcItems: qcs.flatMap(q => data.index.qcItems.get(text(q.qcno)) || []), legacyQcs: data.index.legacyQcs.get(poid) || [], grns: data.index.grns.get(poid) || [], grnItems: data.index.grnItems.get(poid) || [] };
  const receipts = receiptState(raw, receiptData, poid); warnings.push(...receipts.warnings);
  const items = raw.map(item => {
    const id = String(item._id), quantity = numeric(item.quantity), accepted = Math.max(numeric(item.acceptedQuantity) || 0, receipts.accepted.get(id) || 0), rejected = Math.max(numeric(item.rejectedQuantity) || 0, receipts.rejected.get(id) || 0);
    if (quantity === null || quantity <= 0) warnings.push('One or more PO items have no valid ordered quantity');
    if (accepted > (quantity || 0) + 1e-8 || (numeric(item.acceptedQuantity) || 0) < 0) warnings.push('Accepted quantity is inconsistent with ordered quantity');
    const pending = quantity > 0 ? Math.max(0, quantity - accepted) : null, received = Math.max(accepted, numeric(item.gateReceivedQuantity) || 0, receipts.received.get(id) || 0);
    const v = lineValue(item);
    return { ...item, _id: id, quantity, acceptedquantity: accepted, receivedquantity: received, rejectedquantity: rejected, pendingquantity: pending, linevalue: v.amount, pendingvalue: pending !== null && v.amount !== null && quantity > 0 ? roundMoney(v.amount * pending / quantity) : null, price: v.price ?? item.price, gstamount: v.gstamount ?? item.gstamount, valueSource: v.source };
  });
  const allLineValues = items.length && items.every(l => l.linevalue !== null), stored = firstNumber(header, ['grandtotal', 'actualAmount', 'netprice', 'total', 'totalamount', 'amount', 'price']);
  const value = allLineValues ? sum(items.map(l => l.linevalue)) : stored;
  if (value === null) warnings.push('PO value cannot be determined');
  const store = data.index.storeIds.get(String(header.storeid)) || [header.storename, header.store, header.deliverylocation].map(v => data.index.storeNames.get(lower(v))).find(Boolean);
  const inst = data.index.institutions.get(String(store?.institutionid));
  const person = data.index.users.get(lower(header.creatorEmail || header.user)) || data.index.users.get(String(header.creatorName || ''));
  const vendor = data.index.vendors.get(String(header.vendorid));
  const isApproved = approved(header), pendingItems = items.filter(l => l.pendingquantity > 1e-8), isClosed = closed.has(lower(header.postatus)) || approvalRejected.has(lower(header.approvalStatus));
  const fullyReceived = items.length > 0 && items.every(l => l.pendingquantity === 0);
  const validation = [...new Set(warnings)], needsReview = isApproved && !isClosed && validation.length > 0;
  const isOpen = isApproved && !isClosed && !needsReview && pendingItems.length > 0;
  const awaiting = pendingItems.some(l => l.receivedquantity > l.acceptedquantity + 1e-8), partial = items.some(l => l.acceptedquantity > 0);
  const status = needsReview ? 'Needs review' : isClosed ? 'Closed / rejected' : !isApproved ? 'Not approved' : fullyReceived ? 'Fully received' : items.some(l => l.rejectedquantity > 0) ? 'Disputed delivery' : awaiting ? 'Awaiting inspection' : partial ? 'Partially received' : 'Not received';
  const approvalEvents = [...(data.index.approvals.get(poid) || []), ...(data.index.approvals.get(String(header._id)) || [])].filter(a => lower(a.action) === 'approved').map(a => date(a.actionDate)).filter(Boolean).sort((a, b) => b - a);
  const created = date(header.createdtime) || date(header.createdAt) || date(header.updatedate), approval = date(header.approvedtime) || approvalEvents[0] || null, ageDays = age(approval || created, now), due = date(header.deliverydate);
  const dueEnd = due && /^\d{4}-\d{2}-\d{2}$/.test(String(header.deliverydate)) ? new Date(+due + 86400000 - 1) : due;
  const row = { _id: String(header._id), poid: poid || '(Missing PO number)', prnumber: text(header.prnumber), vendor: text(vendor?.vendorname || vendor?.name || header.vendor), year: text(header.year),
    institution: text(inst?.institution || header.storeunit?.institutionname), department: text(header.departmentname || store?.departmentname), storename: text(store?.storename || header.storename || header.store || header.deliverylocation),
    executive: text(person?.name) || text(header.creatorName || header.name) || text(header.creatorEmail || header.user), executiveemail: text(person?.email || header.creatorEmail || header.user),
    postatus: text(header.postatus), approvalstatus: text(header.approvalStatus), status, poType: text(header.poType), deliveryType: text(header.deliveryType),
    value, pendingvalue: items.every(l => l.pendingvalue !== null) ? sum(items.map(l => l.pendingvalue)) : null, pendingitems: pendingItems.length, accepteditems: items.filter(l => l.acceptedquantity > 0).length,
    podate: created, approveddate: approval, deliverydate: /^\d{4}-\d{2}-\d{2}$/.test(String(header.deliverydate)) ? header.deliverydate : due, overdue: isOpen && !!dueEnd && +dueEnd < +now, overdueLabel: isOpen && dueEnd && +dueEnd < +now ? 'Yes' : 'No',
    ageDays, ageband: ageDays === null ? 'Unknown' : ageDays <= 7 ? '0–7 days' : ageDays <= 30 ? '8–30 days' : ageDays <= 60 ? '31–60 days' : ageDays <= 90 ? '61–90 days' : 'Over 90 days',
    isOpen, needsReview, partial, awaiting, warnings: validation, valueSource: allLineValues ? 'PO item values' : 'Stored PO total', totalMismatch: allLineValues && stored !== null && Math.abs(stored - value) > 0.01
  };
  const institution = { ...data.institution, ...(inst ? { institutionname: inst.institution } : {}), ...(store ? { address: store.campusaddress || store.address || data.institution?.address, logolink: store.logolink || data.institution?.logolink, phone: store.campusphone || store.phone, email: store.campusemail || store.email, gst: store.gstin } : {}) };
  const resolvedHeader = { ...header, storename: row.storename, departmentname: row.department, deliverylocation: row.storename, deliveryaddress: store?.address || store?.campusaddress || store?.location || header.deliveryaddress, deliveryphone: store?.phone || store?.contactnumber || header.deliveryphone, deliveryemail: store?.email || store?.campusemail || header.deliveryemail, deliverycontactperson: store?.storemanager || store?.contactperson || header.deliverycontactperson };
  return { row, items, institution, header: resolvedHeader };
}
const fields = { poid: 'PO number', prnumber: 'PR number', vendor: 'Vendor', executive: 'Executive', executiveemail: 'Executive email', storename: 'Store', institution: 'Institution', department: 'Department', year: 'Year', postatus: 'PO status', approvalstatus: 'Approval status', status: 'Fulfilment status', poType: 'PO type', deliveryType: 'Delivery type', overdueLabel: 'Overdue', ageband: 'Ageing band', value: 'PO value', pendingvalue: 'Pending goods value' };
function filtered(rows, query) {
  if (!Array.isArray(query.filters || []) || (query.filters || []).length > 30) throw Error('Use up to 30 filters');
  let from, to;
  for (const key of ['from', 'to']) if (query[key]) { if (!/^\d{4}-\d{2}-\d{2}$/.test(query[key]) || !date(query[key]) || day(date(query[key])) !== query[key]) throw Error('Enter valid filter dates'); if (key === 'from') from = date(query[key]); else to = new Date(+date(query[key]) + 86400000 - 1); }
  if (from && to && from > to) throw Error('From date must be before To date');
  const dateField = query.dateField || 'podate'; if (!['podate', 'approveddate', 'deliverydate'].includes(dateField)) throw Error('Select a valid date field');
  for (const f of query.filters || []) {
    if (!Object.hasOwn(fields, f?.field) || !['equals', 'contains', 'in', 'gte', 'lte'].includes(f.operator)) throw Error('Invalid report filter');
    if (['value', 'pendingvalue'].includes(f.field)) { if (!['equals', 'gte', 'lte'].includes(f.operator) || numeric(f.value) === null) throw Error('Enter a numeric amount filter'); }
    else if (f.operator === 'in') { if (!Array.isArray(f.values) || f.values.length > 100 || f.values.some(v => typeof v !== 'string')) throw Error('Select valid filter values'); }
    else if (!['equals', 'contains'].includes(f.operator) || typeof f.value !== 'string' || f.value.length > 300) throw Error('Enter a valid filter value');
  }
  return rows.filter(row => {
    const d = date(row[dateField]); if ((from && (!d || d < from)) || (to && (!d || d > to))) return false;
    return (query.filters || []).every(f => {
      if (['value', 'pendingvalue'].includes(f.field)) return row[f.field] !== null && (f.operator === 'gte' ? row[f.field] >= Number(f.value) : f.operator === 'lte' ? row[f.field] <= Number(f.value) : row[f.field] === Number(f.value));
      const v = lower(row[f.field]); return f.operator === 'in' ? f.values.some(x => lower(x) === v) : f.operator === 'equals' ? v === lower(f.value) : v.includes(lower(f.value));
    });
  });
}
function group(rows, field) {
  return [...by(rows.map(r => ({ ...r, [field]: text(r[field]) || '(Not specified)' })), field)].map(([name, records]) => ({ name, field, count: records.length, value: sum(records.map(r => r.value)), pendingvalue: sum(records.map(r => r.pendingvalue)) })).sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
}
function report(data, query = {}, now = new Date()) {
  data = indexData(data);
  const all = data.pos.filter(approved).map(po => evaluate(po, data, now).row), eligible = all.filter(r => r.isOpen || r.needsReview), result = filtered(eligible, query), rows = result.filter(r => r.isOpen), review = result.filter(r => r.needsReview);
  return { rows, review, summary: { count: rows.length, value: sum(rows.map(r => r.value)), pendingvalue: sum(rows.map(r => r.pendingvalue)), unknownPendingValue: rows.filter(r => r.pendingvalue === null).length, overdue: rows.filter(r => r.overdue).length, partial: rows.filter(r => r.partial).length, awaiting: rows.filter(r => r.awaiting).length, review: review.length },
    charts: Object.fromEntries(['status', 'vendor', 'executive', 'ageband'].map(f => [f, group(rows, f)])),
    fields: Object.entries(fields).map(([field, label]) => ({ field, label, numeric: ['value', 'pendingvalue'].includes(field) })),
    options: Object.fromEntries(Object.keys(fields).filter(f => !['value', 'pendingvalue'].includes(f)).map(f => [f, [...new Set(eligible.map(r => text(r[f])))].sort()])), institution: data.institution, generatedAt: now, timezone: 'Asia/Kolkata' };
}
module.exports = { approved, evaluate, report, filtered, fields, lineValue };

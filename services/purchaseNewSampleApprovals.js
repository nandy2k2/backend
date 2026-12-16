const KINDS = { purchasenewdepartmentworkflowds: 'Department', purchasenewinstitutionworkflowds: 'Institution', purchasenewstoreworkflowds: 'Store' };
function model(Model, item) {
  if (!item?.samplebatchid) return Model;
  return { find(query) { return { lean: async () => {
    const kind = KINDS[Model.modelName] || query.workflowtype;
    const levels = item.sampleworkflow?.[kind];
    if (!Array.isArray(levels) || !levels.length) throw Error(`Sample approval route missing for ${kind}`);
    return levels.filter(l => (!query.approverrole || l.approverrole === query.approverrole) && l.active !== 'No');
  } }; } };
}
function assigned(item, role, email) {
  const levels = item.sampleworkflow?.[item.stage] || [];
  return levels.some(l => l.active !== 'No' && l.level === item.currentlevel && l.approverrole === role && String(l.approveremail).toLowerCase() === String(email).toLowerCase());
}
async function queue(Model, existing, colid, role, email, stages) {
  const samples = await Model.find({ colid, samplebatchid: { $type: 'string' }, stage: { $in: stages }, currentlevel: { $gt: 0 } }).sort({ createdAt: 1 }).lean();
  return [...existing.filter(r => !r.samplebatchid), ...samples.filter(r => assigned(r, role, email))];
}
function context(items) {
  const rows = Array.isArray(items) ? items : [items];
  const ids = new Set(rows.map(r => r?.samplebatchid || ''));
  if (ids.size > 1) throw Error('Do not combine sample batches or sample and live records');
  return rows[0]?.samplebatchid ? { samplebatchid: rows[0].samplebatchid, sampleworkflow: rows[0].sampleworkflow } : {};
}
module.exports = { model, assigned, queue, context };

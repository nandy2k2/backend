const fields = ['academicyear','regulation','exam','examcode','program','programcode','semester','course','coursecode','coursemastercode','student','regno','email','phone','section','batch','papertype','coursetype','subjecttype','type','fees','paymentstatus','submissionid','ledgerfeeid','admitcardeligible','examdate','examslot','building','examroom'];
const clean = value => String(value ?? '').trim();
const bucket = row => /^(paid|waived)$/i.test(clean(row.paymentstatus)) ? 'Paid' : 'Unpaid';
function query(colid, filters = []) {
  if (!Array.isArray(filters) || filters.length > 30) throw Error('Use at most 30 filters');
  const clauses = filters.map(({field, operator, value}) => {
    if (!fields.includes(field) || !['equals','contains','in','blank'].includes(operator)) throw Error('Invalid filter');
    if (operator === 'blank') return { $or: [{[field]:''},{[field]:null}] };
    const values = (Array.isArray(value) ? value : [value]).map(clean).filter(Boolean);
    if (!values.length || values.length > 200) throw Error('Enter filter values');
    if (operator === 'in') return {[field]:{$in:values}};
    if (operator === 'equals') return {[field]:values[0]};
    return {[field]:{$regex:values[0].replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),$options:'i'}};
  });
  return {colid,...(clauses.length ? {$and:clauses} : {})};
}
function summarize(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.academicyear,row.examcode,row.programcode,row.semester,row.coursecode,row.papertype || row.coursetype || row.subjecttype || '']);
    if (!groups.has(key)) groups.set(key,{key,academicyear:row.academicyear,exam:row.exam,examcode:row.examcode,program:row.program,programcode:row.programcode,semester:row.semester,course:row.course,coursecode:row.coursecode,papertype:row.papertype || row.coursetype || row.subjecttype || '',Paid:0,Unpaid:0,total:0});
    const group=groups.get(key);group[bucket(row)]++;group.total++;
  }
  return [...groups.values()];
}
module.exports={fields,query,bucket,summarize};

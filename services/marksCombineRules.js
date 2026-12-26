// Marks of several examiners: the difference between them, who needs another examiner, and the one mark that is used.
// Pure functions, no database.
const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100, text = v => (v == null ? '' : String(v)).trim();
const METHODS = { average: 'Average of all', best: 'Highest mark', lowest: 'Lowest mark', first: 'Examiner 1 only', last: 'Last examiner only', best2: 'Average of the best two', closest2: 'Average of the closest two', median: 'Middle mark' };
const MAIN = ['average', 'best', 'lowest', 'best2', 'closest2', 'median', 'first', 'last'], FINAL = ['average', 'best', 'last', 'best2', 'closest2', 'median', 'lowest', 'first'], ROUNDING = ['none', 'nearest', 'up'];
const DEFAULT = { method: 'average', finalmethod: 'average', limittype: 'marks', limit: null, rounding: 'none', accepted: [] };
const mean = l => l.reduce((n, x) => n + x.total, 0) / l.length;
// marks: [{ no, total }]. Returns the mark and the examiners it was taken from.
function combine(marks, method) {
  const l = [...marks].sort((a, b) => a.no - b.no); if (!l.length) return null;
  const high = [...l].sort((a, b) => b.total - a.total || a.no - b.no); let use = l;
  if (method === 'best') use = [high[0]]; else if (method === 'lowest') use = [high[high.length - 1]]; else if (method === 'first') use = [l[0]]; else if (method === 'last') use = [l[l.length - 1]];
  else if (l.length > 2 && method === 'best2') use = high.slice(0, 2);
  // Two pairs equally close: the higher pair is used.
  else if (l.length > 2 && method === 'closest2') { let gap = Infinity; for (let i = 0; i + 1 < high.length; i++) { const d = round2(high[i].total - high[i + 1].total); if (d < gap) { gap = d; use = [high[i], high[i + 1]]; } } }
  else if (l.length > 2 && method === 'median') { const m = Math.floor(high.length / 2); use = high.length % 2 ? [high[m]] : [high[m - 1], high[m]]; }
  return { value: mean(use), from: use.map(x => x.no).sort((a, b) => a - b) };
}
const roundTo = (v, how, full) => Math.min(full, how === 'nearest' ? Math.round(round2(v)) : how === 'up' ? Math.ceil(round2(v)) : round2(v));
function cleanRule(b = {}) {
  const v = { method: text(b.method) || 'average', finalmethod: text(b.finalmethod) || 'average', limittype: b.limittype === 'percent' ? 'percent' : 'marks', rounding: text(b.rounding) || 'none' }, errors = {}, t = text(b.limit);
  if (!MAIN.includes(v.method)) errors.method = 'Choose how to combine the marks'; if (!FINAL.includes(v.finalmethod)) errors.finalmethod = 'Choose the final rule'; if (!ROUNDING.includes(v.rounding)) errors.rounding = 'Choose the rounding';
  v.limit = t === '' ? null : Number(t); if (v.limit !== null && (!Number.isFinite(v.limit) || v.limit < 0 || v.limit > (v.limittype === 'percent' ? 100 : 10000) || round2(v.limit) !== v.limit)) errors.limit = v.limittype === 'percent' ? 'Enter 0 to 100, with at most 2 decimals' : 'Enter 0 or more, with at most 2 decimals';
  return { value: v, errors };
}
// One student and one sub-component. examiners: [{ id, no, extra, total }]; total is null until the mark is entered.
// states: waiting (a mark is missing), over (difference above the limit), third (another examiner has not entered yet), ok.
function decide(examiners, full, rule, accepted = false) {
  const main = examiners.filter(x => !x.extra), extra = examiners.filter(x => x.extra), have = main.filter(x => x.total != null), missing = main.length - have.length, all = have.length ? have.map(x => x.total) : [0];
  const diff = have.length > 1 ? round2(Math.max(...all) - Math.min(...all)) : null, limit = rule.limit == null ? null : rule.limittype === 'percent' ? round2(full * rule.limit / 100) : rule.limit, over = diff !== null && limit !== null && diff > limit;
  const out = (state, c) => ({ state, diff, over, value: c ? roundTo(c.value, rule.rounding, full) : null, from: c ? c.from : [] });
  if (missing || !main.length) return out('waiting');
  if (extra.length) return extra.some(x => x.total == null) ? out('third') : { ...out('ok', combine(examiners, rule.finalmethod)), final: true };
  if (over && !accepted) return out('over');
  return { ...out('ok', combine(main, rule.method)), accepted: over };
}
module.exports = { METHODS, MAIN, FINAL, ROUNDING, DEFAULT, combine, roundTo, cleanRule, decide, round2 };

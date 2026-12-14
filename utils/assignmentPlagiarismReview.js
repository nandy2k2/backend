const { convert } = require('html-to-text');
const { extractContent } = require('./assignmentAiContentReview');
const SHINGLE = 8, MAX_PEERS = 50, BUDGET_MS = 30000;
const LIMITATIONS = 'Text similarity within this assignment and institution, not a full internet/publication scan or proof of plagiarism. Quoted/cited passages, common wording and legitimate collaboration can match. Paraphrasing, translations, code structure and image-only content may be missed. Review the sources before taking action. Marks are not reduced automatically.';
function tokens(content) {
  return [...String(content || '').matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['’][\p{L}\p{N}\p{M}]+)*/gu)].map(m => ({ value: m[0].normalize('NFKC').toLocaleLowerCase('en'), start: m.index, end: m.index + m[0].length }));
}
function shingles(words) {
  const result = new Map();
  for (let i = 0; i <= words.length - SHINGLE; i++) {
    const value = words.slice(i, i + SHINGLE).map(w => w.value).join(' ');
    if (!result.has(value)) result.set(value, []);
    result.get(value).push(i);
  }
  return result;
}
function prepare(content, prompt) {
  const words = tokens(content), source = shingles(words), promptKeys = shingles(tokens(prompt));
  const excluded = new Uint8Array(words.length);
  for (const [key, positions] of source) if (promptKeys.has(key)) for (const i of positions) excluded.fill(1, i, i + SHINGLE);
  const eligibleWords = excluded.reduce((n, v) => n + (v ? 0 : 1), 0);
  return { words, source, excluded, eligibleWords, content };
}
function match(input, peerContent) {
  const peerWords = tokens(peerContent), peerKeys = shingles(peerWords), mask = new Uint8Array(input.words.length);
  for (const [key, positions] of input.source) if (peerKeys.has(key)) for (const i of positions) for (let j = i; j < i + SHINGLE; j++) if (!input.excluded[j]) mask[j] = 1;
  return { mask, peerWords: peerWords.length, matchedWords: mask.reduce((n, v) => n + v, 0) };
}
function excerpts(input, mask) {
  const ranges = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const start = i; while (i + 1 < mask.length && mask[i + 1]) i++;
    if (i - start + 1 >= SHINGLE) ranges.push(input.content.slice(input.words[start].start, input.words[i].end).slice(0, 600));
    if (ranges.length >= 3) break;
  }
  return ranges;
}
const percentage = (matched, total) => total ? Math.round(10000 * matched / total) / 100 : null;
function peerQuery(submission, colid) {
  const q = { colid, assignmentid: submission.assignmentid, _id: { $ne: submission._id } };
  const exclude = [];
  if (submission.regno) exclude.push({ regno: { $ne: submission.regno } });
  if (submission.email) exclude.push({ email: { $not: new RegExp('^' + String(submission.email).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i') } });
  if (!exclude.length) throw Error('A student identity is required to exclude their own submissions');
  q.$and = exclude;
  return q;
}
async function reviewSubmission({ submission, assignment, colid, checkedby, Model = require('../Models/neplmsassignmentsubmissionds'), extract = extractContent, now = Date.now }) {
  const started = now(), base = { checked: true, checkedat: new Date(), checkedby, method: '8-word exact text-shingle coverage', version: 1,
    scope: 'Other students, same assignment, same institution', limitations: LIMITATIONS, percentage: null,
    totalReferences: 0, comparedReferences: 0, unreadableReferences: 0, partialReferences: 0, sources: [], maxReferences: MAX_PEERS };
  try {
    const target = await extract(submission, colid, { timeoutMs: 8000 });
    const prompt = convert([assignment?.title, assignment?.description].filter(Boolean).join('\n'), { wordwrap: false });
    const input = prepare(target.content, prompt);
    Object.assign(base, { attachmentStatus: target.attachmentStatus, inspectedCharacters: target.content.length,
      inspectedWords: input.words.length, eligibleWords: input.eligibleWords, excludedPromptWords: input.words.length - input.eligibleWords, truncated: target.truncated });
    if (input.eligibleWords < 30) return { ...base, status: 'Insufficient readable content', summary: 'At least 30 non-prompt words are required. No percentage was calculated.' };
    const query = peerQuery(submission, colid);
    base.totalReferences = await Model.countDocuments(query);
    const candidates = await Model.find(query).select('_id comments key url bucket originalname filename').sort({ submitteddate: -1, _id: -1 }).limit(MAX_PEERS).lean();
    const combined = new Uint8Array(input.words.length); let next = 0, attempted = 0;
    async function worker() {
      while (next < candidates.length && now() - started < BUDGET_MS) {
        const peer = candidates[next++]; attempted++;
        let readable;
        try { readable = await extract(peer, colid, { timeoutMs: 8000 }); }
        catch { base.unreadableReferences++; continue; }
        const result = match(input, readable.content);
        if (result.peerWords < SHINGLE) { base.unreadableReferences++; continue; }
        base.comparedReferences++;
        if (readable.truncated || !['No attachment', 'Attachment text inspected'].includes(readable.attachmentStatus)) base.partialReferences++;
        for (let i = 0; i < combined.length; i++) if (result.mask[i]) combined[i] = 1;
        if (result.matchedWords) base.sources.push({ submissionid: String(peer._id), matchedWords: result.matchedWords,
          percentage: percentage(result.matchedWords, input.eligibleWords), excerpts: excerpts(input, result.mask) });
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, candidates.length) }, worker));
    const matchedWords = combined.reduce((n, v) => n + v, 0);
    const partial = !!target.truncated || !['No attachment', 'Attachment text inspected'].includes(target.attachmentStatus) || base.partialReferences > 0 || base.unreadableReferences > 0 || attempted < base.totalReferences;
    base.sources.sort((a, b) => b.matchedWords - a.matchedWords || a.submissionid.localeCompare(b.submissionid));
    base.sources = base.sources.slice(0, 5);
    if (!base.comparedReferences) return { ...base, status: 'No comparable submissions', partial, attemptedReferences: attempted,
      summary: 'No readable other-student submissions were available within the comparison limits. No percentage was calculated.' };
    return { ...base, percentage: percentage(matchedWords, input.eligibleWords), matchedWords, partial, attemptedReferences: attempted,
      status: partial ? 'Partial comparison' : 'Completed', elapsedMs: now() - started,
      summary: 'Percentage of inspected non-prompt words covered by matching sequences of at least 8 words in the compared submissions. Overlapping matches are counted once. Up to 50 recent submissions and a bounded processing window are checked.' };
  } catch {
    return { ...base, status: 'Check failed', percentage: null, summary: 'Similarity checking could not be completed. No plagiarism percentage was calculated; academic evaluation is retained.' };
  }
}
module.exports = { reviewSubmission, prepare, match, excerpts, peerQuery, percentage, SHINGLE, MAX_PEERS, LIMITATIONS };

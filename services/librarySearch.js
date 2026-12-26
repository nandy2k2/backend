// Book search that forgives spelling: Tagore / Tagor / Thakur-style vowels, double letters, initials, any order of names and several authors.
// The database narrows the list with a loose pattern; the exact scoring is done here.
const flat = v => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(), words = v => flat(v).replace(/[’'`]/g, '').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
const SKIP = new Set(['and', 'et', 'al', 'the', 'of', 'a', 'an', 'by', 'in', 'on', 'to', 'for', 'dr', 'prof', 'ed', 'eds', 'edited']);
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), latin = w => /^[a-z]+$/.test(w);
// The sound of a word: vowels, h and y after the first letter are dropped and letters that sound alike become one.
function sound(w) {
  let s = w.replace(/(.)\1+/g, '$1').replace(/ph/g, 'f').replace(/sch|sh|ch(?=r)/g, 's').replace(/ck|q/g, 'k').replace(/x/g, 'ks').replace(/c(?=[eiy])/g, 's').replace(/ch/g, 's').replace(/c/g, 'k').replace(/g(?=[eiy])/g, 'j').replace(/z/g, 's').replace(/[wb]/g, 'v');
  const first = /[aeiou]/.test(s[0]) ? 'a' : s[0] || ''; s = s.slice(1).replace(/[aeiouhy]/g, ''); return (first + s).replace(/(.)\1+/g, '$1');
}
function distance(a, b, max) { if (Math.abs(a.length - b.length) > max) return max + 1; let p = Array.from({ length: b.length + 1 }, (_, i) => i), q = []; for (let i = 1; i <= a.length; i++) { const c = [i]; for (let j = 1; j <= b.length; j++) { c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) c[j] = Math.min(c[j], q[j - 2] + 1); } q = p; p = c; } return p[b.length]; }
// How alike two words are, 0 to 1.
function alike(q, w) {
  if (q === w) return 1; if (w.startsWith(q) && q.length >= 2) return 0.94; if (q.length === 1 || w.length === 1) return q[0] === w[0] ? 0.8 : 0;
  if (!latin(q) || !latin(w)) return w.includes(q) ? 0.85 : 0; const a = sound(q), b = sound(w);
  if (a === b && a.length >= 2 && Math.abs(q.length - w.length) <= 3) return 0.88; if (a.length >= 3 && b.startsWith(a) && w.length > q.length) return 0.8;
  const len = Math.max(q.length, w.length), max = len >= 8 ? 2 : len >= 4 ? 1 : 0, d = distance(q, w, max); return max && d <= max && (q[0] === w[0] || len >= 6) ? 0.9 - d * 0.07 : 0;
}
const CLASS = { c: '[ckqs]', k: '[ckqx]', q: '[ckq]', s: '[scz]', z: '[zs]', g: '[gj]', j: '[jgz]', v: '[vwb]', w: '[wv]', b: '[bv]', f: '(?:f|ph)', p: '(?:p|f)', x: '(?:x|ks|cks)', n: '[nm]', m: '[mn]' }, SOFT = "[aeiouhy'’`\u00c0-\u024f]*", START = '(?:^|[^A-Za-z\u00c0-\u024f])';
// A pattern for the database that finds the word also when vowels, double letters or one consonant differ.
function loose(w) {
  if (!latin(w)) return esc(w); if (w.length < 3) return START + esc(w);
  const vowel = /[aeiou]/.test(w[0]), cons = [...w.replace(/(.)\1+/g, '$1').replace(/ph/g, 'f').replace(/[aeiouhy]/g, (c, i) => (i === 0 && !/[aeiou]/.test(c) ? c : ''))], one = list => list.map(c => `${CLASS[c] || c}+`).join(SOFT);
  const head = vowel ? '[aeiouhy\u00c0-\u024f]+' : '', all = [one(cons)]; if (cons.length >= 4) cons.forEach((_, i) => { if (i || vowel) all.push(one(cons.filter((__, j) => j !== i))); }); if (cons.length >= 3) for (let i = vowel ? 0 : 1; i < cons.length - 1; i++) { const c = [...cons]; [c[i], c[i + 1]] = [c[i + 1], c[i]]; all.push(one(c)); }
  return `${START}${head}(?:${all.join('|')})`;
}
const terms = (q, most = 8) => { const all = words(q).slice(0, most), kept = all.filter(w => !SKIP.has(w)); return kept.length ? kept : all; };
const FIELDS = { any: ['title', 'author', 'subject', 'keywords', 'publisher', 'category', 'classificationnumber'], title: ['title'], author: ['author'], number: [] };
const WEIGHT = { title: 1, author: 1, subject: 0.8, keywords: 0.75, category: 0.7, publisher: 0.65, classificationnumber: 0.9 };
// The ways to read a query: as typed, with two neighbours joined (Rabindra nath) and with RK read as the initials R K.
function readings(q) {
  const t = terms(q), out = [t]; for (let i = 0; i < t.length - 1 && t.length <= 6; i++) if (latin(t[i]) && latin(t[i + 1]) && t[i].length > 1 && t[i + 1].length > 1) out.push([...t.slice(0, i), t[i] + t[i + 1], ...t.slice(i + 2)]);
  if (t.some(w => w.length > 2) && t.some(w => latin(w) && w.length === 2)) out.push(t.flatMap(w => (latin(w) && w.length === 2 ? [...w] : [w]))); return out;
}
const NUMBER = ['accessionno', 'isbn', 'barcodevalue'], bare = v => flat(v).replace(/[\s-]/g, ''), number = q => { const b = bare(q); return /\d/.test(b) && b.length <= 40 ? b : ''; };
// Every word must be found. A single letter is an initial: it raises the score but is never required next to longer words.
function filter(q, field = 'any') {
  const f = (FIELDS[field] || FIELDS.any).filter(x => !NUMBER.includes(x)), n = number(q), or = [];
  if (f.length) for (const list of readings(q)) { const long = list.filter(w => w.length > 1), use = long.length ? long : list; if (use.length) or.push({ $and: use.map(w => ({ $or: f.map(x => ({ [x]: new RegExp(loose(w), 'i') })) })) }); }
  if (n && ['any', 'number'].includes(field)) for (const x of NUMBER) or.push({ [x]: new RegExp([...n].map(esc).join('[\\s-]*'), 'i') }); return or.length ? { $or: or } : null;
}
function rate(row, list, f) {
  const has = list.some(w => w.length > 1); let sum = 0, n = 0;
  for (const w of list) { let best = 0; for (const x of f) if (row[x]) for (const o of words(row[x])) best = Math.max(best, alike(w, o) * WEIGHT[x]);
    if (w.length === 1 && has) { sum += best ? 0.05 : 0; continue; } if (best < 0.45) return 0; sum += best; n++; }
  return n ? sum / n : 0;
}
function score(row, q, field = 'any') {
  const f = (FIELDS[field] || FIELDS.any).filter(x => !NUMBER.includes(x)), n = number(q); let best = f.length ? Math.max(0, ...readings(q).map(l => rate(row, l, f))) : 0;
  if (n && ['any', 'number'].includes(field)) for (const x of NUMBER) { const v = bare(row[x]); if (v) best = Math.max(best, v === n ? 1.4 : v.startsWith(n) || (n.length >= 3 && v.includes(n)) ? 0.9 : 0); } return best;
}
const authors = v => String(v || '').split(/\s*(?:;|&|\||\/|\band\b|\bwith\b|\bet al\b\.?)\s*/i).map(s => s.trim().replace(/^,|,$/g, '')).filter(Boolean);
// Names without initials, sounds only, sorted: "Kernighan, B. & Ritchie D." and "Dennis Ritchie, Brian Kernighan" share their surnames.
const people = v => new Set(words(v).filter(w => w.length > 2 && !SKIP.has(w)).map(w => (latin(w) ? sound(w) : w)));
const sameAuthors = (a, b) => { const x = people(a), y = people(b); if (!x.size || !y.size) return x.size === y.size; const [s, l] = x.size <= y.size ? [x, y] : [y, x]; let hit = 0; for (const p of s) if (l.has(p)) hit++; return hit / s.size >= 0.5; };
const titleKey = b => `${terms(b.title, 40).join(' ')}|${words(b.edition).join('')}`;
// Copies of one title become one entry, also when the author is written in another way.
function group(books) {
  const map = new Map(); for (const b of books) { const k = titleKey(b); if (!map.has(k)) map.set(k, []); const list = map.get(k), hit = list.find(g => sameAuthors(g.author, b.author)); if (hit) { hit.copies.push(b); if (String(b.author || '').length > String(hit.author || '').length) hit.author = b.author; } else list.push({ key: `${k}|${b._id}`, title: b.title, author: b.author, score: b.score || 0, copies: [b] }); }
  return [...map.values()].flat().map(g => { const of = f => g.copies.map(c => c[f]).find(Boolean) || ''; return { ...g, score: Math.max(...g.copies.map(c => c.score || 0)), authors: authors(g.author), isbn: of('isbn'), publisher: of('publisher'), category: of('category'), subject: of('subject'), edition: of('edition'), publicationyear: of('publicationyear'), language: of('language'), total: g.copies.length, available: g.copies.filter(c => /^available$/i.test(c.status || '')).length }; });
}
async function search(Book, base, q, { field = 'any', limit = 2500, select = '' } = {}) {
  const pattern = filter(q, field); if (!pattern) return { rows: [], more: false };
  const found = await Book.find({ $and: [base, pattern] }).select(select).limit(limit + 1).lean(), rows = found.slice(0, limit).map(b => ({ ...b, score: score(b, q, field) })).filter(b => b.score > 0);
  const top = Math.max(0, ...rows.map(r => r.score)); return { rows: rows.filter(r => r.score >= top - 0.45).sort((a, b) => b.score - a.score || String(a.title).localeCompare(String(b.title))), more: found.length > limit, close: top > 0 && top < 0.9 };
}
module.exports = { words, sound, alike, terms, filter, score, authors, sameAuthors, group, search };

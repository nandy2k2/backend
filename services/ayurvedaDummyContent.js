// Made-up but sensible Ayurveda content for the dummy data generator: courses, question papers, marks and small PDF files.
const PDFDocument = require('pdfkit');
const { defaultPattern } = require('./ayurvedaExamRules');
const PROGRAM = 'Ayurvedacharya (BAMS) - Dummy data', SEMESTER = '1';
const COURSES = [
  { key: 'PV', course: 'Padartha Vigyan', topics: [['Dravya', 'the substance in which qualities and actions reside'], ['Guna', 'a quality that stays in a substance without acting'], ['Karma', 'an action that joins or separates substances'], ['Samanya', 'the factor of similarity that causes increase'], ['Vishesha', 'the factor of difference that causes decrease'], ['Samavaya', 'the inseparable relation between a substance and its qualities'], ['Pratyaksha', 'knowledge gained directly through the senses'], ['Anumana', 'knowledge gained by inference']] },
  { key: 'KS', course: 'Kriya Sharir', topics: [['Vata', 'the dosha that governs movement'], ['Pitta', 'the dosha that governs digestion and heat'], ['Kapha', 'the dosha that governs stability and lubrication'], ['Agni', 'the power that digests and transforms food'], ['Rasa dhatu', 'the first tissue, which nourishes the whole body'], ['Rakta dhatu', 'the tissue that sustains life and complexion'], ['Ojas', 'the essence of all seven tissues'], ['Mala', 'the waste products that support the body when balanced']] },
  { key: 'RS', course: 'Rachana Sharir', topics: [['Asthi', 'the bones that support the body'], ['Sandhi', 'the joints between bones'], ['Snayu', 'the ligaments that bind the joints'], ['Peshi', 'the muscles that cover the bones'], ['Sira', 'the vessels that carry blood'], ['Dhamani', 'the pulsating vessels that arise from the heart'], ['Srotas', 'the channels that carry body materials'], ['Marma', 'the vital points of the body']] },
  { key: 'YS', course: 'Yoga and Swasthavritta', elective: true, topics: [['Dinacharya', 'the daily routine for keeping healthy'], ['Ratricharya', 'the routine to be followed at night'], ['Ritucharya', 'the routine to be followed in each season'], ['Sadvritta', 'the code of good conduct'], ['Asana', 'a steady and comfortable posture'], ['Pranayama', 'the regulation of breath'], ['Vyayama', 'exercise done to half of ones strength'], ['Ahara vidhi', 'the rules for taking food']] },
  { key: 'DP', course: 'Dravyaguna Practical', practical: true, topics: [] }
];

// A complete question paper in the BAMS format, with the right answer of every multiple choice question.
function paperFor(course) {
  const t = course.topics, n = t.length, L = 'ABCD', questions = [], key = [];
  for (let i = 0; i < 20; i++) {
    const a = i % n, right = (i * 3 + 1) % 4, others = [1, 2, 3].map(d => (a + d + (i >= n ? 1 : 0) + (i >= 2 * n ? 1 : 0)) % n), kind = Math.floor(i / n);
    const cell = x => (kind === 0 ? t[x][1] : kind === 1 ? t[x][0] : `${t[x][0]}: ${t[x === a ? x : (x + 1) % n][1]}`), options = others.map(cell); options.splice(right, 0, cell(a));
    questions.push({ no: `1.${i + 1}`, text: kind === 0 ? `Which statement describes ${t[a][0]}?` : kind === 1 ? `Which term means ${t[a][1]}?` : `Which pair is correctly matched? (Set ${i - 2 * n + 1})`, options }); key.push(L[right]);
  }
  t.forEach(([w], i) => questions.push({ no: `2.${i + 1}`, text: `Write a short note on ${w}.` }));
  for (let i = 0; i < 4; i++) questions.push({ no: `3.${i + 1}`, text: `Explain ${t[i][0]} and ${t[i + 4][0]} in detail, with their importance in practice.` });
  return { questions, key };
}

// Spreads a mark over equal questions in whole marks, or half marks when needed.
const spread = (sum, count, max) => { const out = Array(count).fill(0); let left = sum; for (let i = 0; i < count; i++) { const v = Math.min(max, Math.ceil((left / (count - i)) * 2) / 2); out[i] = v; left -= v; } return out; };
// Question-wise answers that add up to `total`; the multiple choice part is given, because both examiners share the OMR marks.
function answersFor(total, mcq) {
  const rest = total - mcq, short = Math.min(40, Math.round(rest / 2)), long = rest - short, a = {};
  if (mcq < 0 || mcq > 20 || rest < 0 || long > 40) throw Error('Dummy marks do not fit the question pattern');
  Array.from({ length: 20 }, (_, i) => { a[`1.${i + 1}`] = i < mcq ? 1 : 0; });
  spread(short, 8, 5).forEach((v, i) => { a[`2.${i + 1}`] = v; }); spread(long, 4, 10).forEach((v, i) => { a[`3.${i + 1}`] = v; });
  return a;
}
const omrAnswers = (key, mcq) => key.map((k, i) => (i < mcq ? k : 'ABCD'[('ABCD'.indexOf(k) + 1) % 4]));

function pdf(draw) {
  return new Promise((resolve, reject) => { const d = new PDFDocument({ size: 'A4', margin: 50 }), parts = []; d.on('data', x => parts.push(x)); d.on('end', () => resolve(Buffer.concat(parts))); d.on('error', reject); draw(d); d.end(); });
}
const head = (d, title, lines) => { d.rect(0, 0, d.page.width, 74).fill('#4338ca'); d.fill('#ffffff').font('Helvetica-Bold').fontSize(17).text(title, 50, 22); d.font('Helvetica').fontSize(9).text('Dummy data for practice. Not a real exam record.', 50, 48); d.fill('#334155').fontSize(10.5); d.y = 92; d.x = 50; lines.forEach(l => d.text(l)); d.moveDown(); };
const syllabusPdf = c => pdf(d => { head(d, 'Syllabus', [`Course: ${c.course} (${c.coursecode})`]); (c.topics.length ? c.topics : [['Drug identification', 'identify the given drugs and state their uses'], ['Preparation', 'prepare the given formulation'], ['Viva voce', 'answer oral questions'], ['Record', 'submit the practical record']]).forEach(([w, m], i) => { d.font('Helvetica-Bold').fontSize(12).fill('#1e293b').text(`Unit ${i + 1}: ${w}`).font('Helvetica').fontSize(10.5).fill('#475569').text(`Meaning, types and practical use. Key idea: ${m}.`).moveDown(0.6); }); });
const formatPdf = c => pdf(d => { head(d, 'Question paper format', [`Course: ${c.course} (${c.coursecode})`, 'Total marks: 100']); defaultPattern.forEach(s => d.font('Helvetica-Bold').fontSize(12).fill('#1e293b').text(`Section ${s.no}: ${s.title}`).font('Helvetica').fontSize(10.5).fill('#475569').text(`${s.count} questions x ${s.marks} mark(s) = ${s.count * s.marks} marks`).moveDown(0.6)); });
const solutionPdf = (c, key) => pdf(d => { head(d, 'Solution and marking guide', [`Course: ${c.course} (${c.coursecode})`]); d.font('Helvetica-Bold').text('Section 1 answers').font('Helvetica').text(key.map((k, i) => `${i + 1}-${k}`).join('   ')).moveDown(); d.font('Helvetica-Bold').text('Sections 2 and 3: points to look for'); c.topics.forEach(([w, m]) => d.font('Helvetica').text(`- ${w}: ${m}. Give half the marks for the definition and half for the explanation.`)); });
const answerPdf = (c, s, part) => pdf(d => { head(d, `Answer book ${part}`, [`Seat no: ${s.seatno}`, `Course: ${c.course} (${c.coursecode})`]); (part === 1 ? c.topics.slice(0, 4) : c.topics.slice(4)).forEach(([w, m], i) => { d.font('Helvetica-Bold').fontSize(12).fill('#1e293b').text(`Q 2.${(part - 1) * 4 + i + 1}`); d.font('Times-Italic').fontSize(14).fill('#1d4ed8').text(`${w} is ${m}. It is described in the classical texts and is used every day in practice. When it is balanced the body stays healthy, and when it is disturbed the physician corrects it with diet, routine and medicine.`, { lineGap: 5 }).moveDown(0.8); }); });
const omrPdf = (c, s, answers) => pdf(d => {
  head(d, 'OMR answer sheet', [`Seat no: ${s.seatno}`, `Course: ${c.course} (${c.coursecode})`]);
  answers.forEach((a, i) => { const x = i < 10 ? 70 : 320, y = 160 + (i % 10) * 44; d.font('Helvetica-Bold').fontSize(12).fill('#1e293b').text(`${i + 1}`, x, y + 4, { lineBreak: false }); 'ABCD'.split('').forEach((o, j) => { const cx = x + 46 + j * 42; d.circle(cx, y + 10, 12); if (o === a) d.fillAndStroke('#111827', '#111827'); else d.stroke('#64748b'); d.font('Helvetica').fontSize(10).fill(o === a ? '#ffffff' : '#334155').text(o, cx - 3.5, y + 6, { lineBreak: false }); }); });
});
module.exports = { PROGRAM, SEMESTER, COURSES, paperFor, answersFor, omrAnswers, spread, files: { syllabusPdf, formatPdf, solutionPdf, answerPdf, omrPdf } };

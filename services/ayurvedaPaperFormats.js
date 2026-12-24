// Question paper formats of Pre Exam Ayurveda > Submit paper and Ayurveda Marks > Enter marks. Each format has its own pair of pages.
// Section fields: part = printed section (I / II), attempt = "any N" (the best N answers count), choice = one question with an OR alternative.
const { defaultPattern } = require('./ayurvedaExamRules');
const mcq = 'Multiple Choice Questions', oneOf = (no, part, marks) => ({ no, part, title: 'Long question', count: 1, marks, choice: true });
const instructions = 'Figures to the right indicate maximum marks for that question.\nAssume suitable data, if required & mention them clearly.\nDraw neat sketches wherever necessary with pencil.\nUse separate blank paper for rough work.\nDo not make any identification marks on the Answer sheet.\nOverwriting carry zero marks.';
const formats = {
  bams: { label: 'Ayurveda (BAMS) format', submit: 'submit-paper', submitTitle: 'Submit paper', marks: 'enter-marks', marksTitle: 'Enter marks', pattern: defaultPattern },
  nursing: {
    label: 'Nursing format', submit: 'submit-paper-nursing', submitTitle: 'Submit paper - Nursing format', marks: 'enter-marks-nursing', marksTitle: 'Enter marks - Nursing format', instructions,
    pattern: [
      { no: 1, part: 'I', title: mcq, count: 6, marks: 1 }, oneOf(2, 'I', 10), { no: 3, part: 'I', title: 'Short note', count: 4, marks: 5, attempt: 3 }, { no: 4, part: 'I', title: 'Answer in Short', count: 4, marks: 2, attempt: 3 },
      { no: 5, part: 'II', title: mcq, count: 7, marks: 1 }, oneOf(6, 'II', 10), { no: 7, part: 'II', title: 'Short note', count: 4, marks: 5, attempt: 3 }, { no: 8, part: 'II', title: 'Answer in Short', count: 5, marks: 2, attempt: 3 }
    ]
  },
  bca: {
    label: 'BCA format', submit: 'submit-paper-bca', submitTitle: 'Submit paper - BCA format', marks: 'enter-marks-bca', marksTitle: 'Enter marks - BCA format', instructions,
    pattern: [
      { no: 1, part: 'I', title: mcq, count: 5, marks: 1 }, { no: 2, part: 'I', title: 'Short Questions', count: 5, marks: 2 }, oneOf(3, 'I', 5), oneOf(4, 'I', 5),
      { no: 5, part: 'II', title: mcq, count: 5, marks: 1 }, { no: 6, part: 'II', title: 'Short Questions', count: 5, marks: 2 }, oneOf(7, 'II', 5), oneOf(8, 'II', 5)
    ]
  }
};
// Records saved before there were several formats have no format and are BAMS.
const keyOf = row => (row?.format && Object.hasOwn(formats, row.format) ? row.format : 'bams');
const byPage = (kind, page) => Object.keys(formats).find(k => formats[k][kind] === page) || '';
const submitPages = Object.values(formats).map(f => f.submit), marksPages = Object.values(formats).map(f => f.marks);
module.exports = { formats, keyOf, byPage, submitPages, marksPages };

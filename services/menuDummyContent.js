// Made-up names and texts for Settings > Menu dummy data generator.
const PDFDocument = require('pdfkit');
const STUDENTS = [['Aarav Joshi', 'Male'], ['Meera Patil', 'Female'], ['Rohan Kulkarni', 'Male'], ['Sneha Desai', 'Female'], ['Vikram Rao', 'Male']];
const NEWCOMERS = [['Kavya Nair', 'Female'], ['Arjun Shetty', 'Male'], ['Pooja Iyer', 'Female']];
const STAFF = [['Dr. Anita Deshpande', 'Professor'], ['Dr. Suresh Menon', 'Associate Professor'], ['Dr. Farah Khan', 'Assistant Professor']];
const NOTES = [['Attends regularly and asks good questions.', 'Read one chapter ahead of every class.'], ['Needs help with Sanskrit terms.', 'Join the extra class on Saturday.'], ['Doing well in practicals.', 'Prepare for the quiz competition.'], ['Attendance has fallen this month.', 'Meet the mentor every week.'], ['Good progress after the last test.', 'Keep solving old question papers.']];
const HEALTH = [[21.4, 13.6], [23.1, 11.2], [26.8, 14.1], [19.2, 10.4], [24.5, 14.8]];
const filePdf = name => new Promise((resolve, reject) => { const d = new PDFDocument({ size: 'A4', margin: 60 }), parts = []; d.on('data', x => parts.push(x)); d.on('end', () => resolve(Buffer.concat(parts))); d.on('error', reject); d.font('Helvetica-Bold').fontSize(20).fillColor('#1e293b').text('Dummy file'); d.moveDown().font('Helvetica').fontSize(12).text(String(name || 'file')).moveDown().text('This file was made by Settings > Menu dummy data generator, so that opening and downloading can be tried.'); d.end(); });
module.exports = { STUDENTS, NEWCOMERS, STAFF, NOTES, HEALTH, filePdf };

// Private storage for answer books, OMR sheets and solutions. Files go to the institution's default AWS storage when it is configured
// (Aws configuration, type AWS, default Yes), otherwise into the database. They are only ever sent through an authenticated route.
const { randomUUID } = require('crypto');
const DB_LIMIT = 14 * 1024 * 1024, S3_LIMIT = 40 * 1024 * 1024;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const deps = {
  config: colid => require('../Models/awsconfig').findOne({ colid, type: /^aws$/i, default: /^yes$/i }).lean(),
  client: (c, region) => new (require('aws-sdk').S3)({ region: region || c.region, accessKeyId: c.username, secretAccessKey: c.password })
};
const usable = c => !!(c?.bucket && c.region && c.username && c.password);
async function put(colid, file, folder = 'exam-answer-files') {
  const c = await deps.config(colid);
  if (!usable(c)) {
    if (file.data.length > DB_LIMIT) throw fail('Files above 14 MB need AWS storage. Set a default AWS configuration for this institution, or upload a smaller scan.', 413);
    return { store: 'db', data: file.data };
  }
  const key = `${colid}/${folder}/${randomUUID()}`;
  try { await deps.client(c).putObject({ Bucket: c.bucket, Key: key, Body: file.data, ContentType: file.mime }).promise(); }
  catch (err) { throw fail(`The file could not be stored in AWS: ${err.message}`, 502); }
  return { store: 's3', key, bucket: c.bucket, region: c.region };
}
async function get(row) {
  // Files of Settings > Menu dummy data generator are not stored. A small PDF with the file name is made when one is opened.
  if (row.store === 'dummy') return require('./menuDummyContent').filePdf(row.filename);
  if (row.store !== 's3') return Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data?.buffer || row.data || []);
  const c = await deps.config(row.colid);
  if (!usable(c)) throw fail('The AWS storage of this institution is not configured any more', 409);
  try { return (await deps.client(c, row.region).getObject({ Bucket: row.bucket, Key: row.key }).promise()).Body; }
  catch (err) { throw fail(`The file could not be read from AWS: ${err.message}`, 502); }
}
async function remove(row) {
  if (row.store !== 's3') return;
  const c = await deps.config(row.colid);
  if (usable(c)) await deps.client(c, row.region).deleteObject({ Bucket: row.bucket, Key: row.key }).promise().catch(err => console.error('Exam file not removed from AWS:', err.message));
}
module.exports = { put, get, remove, deps, usable, S3_LIMIT };

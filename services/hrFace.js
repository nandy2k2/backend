// Face check for attendance: the camera picture is compared with the saved picture of the same employee by AWS Rekognition,
// through the default AWS setting of the institution. The camera picture is not saved. There is no liveness check.
const { fail } = require('./staffGuard'), { Face } = require('../Models/hrstaffds');
const deps = {
  config: colid => require('../Models/awsconfig').findOne({ colid, type: /^aws$/i, default: /^yes$/i }).lean(),
  client: c => new (require('aws-sdk').Rekognition)({ region: c.region, accessKeyId: c.username, secretAccessKey: c.password, maxRetries: 1, httpOptions: { timeout: 15000 } })
};
const usable = c => !!(c && c.username && c.password && c.region), ready = async colid => usable(await deps.config(colid).catch(() => null));
const image = f => { const d = f?.buffer; if (!d?.length) throw fail('Take a picture first', 400, { image: 'Take a picture first' }); if (!((d[0] === 0xff && d[1] === 0xd8) || (d[0] === 0x89 && d[1] === 0x50 && d[2] === 0x4e))) throw fail('Use a JPG or PNG picture', 400, { image: 'Use a JPG or PNG picture' }); return d; };
async function open(colid) { const c = await deps.config(colid); if (!usable(c)) throw fail('Face check needs an AWS setting with access key and region. Add it in AWS configuration and mark it as default.', 409); return deps.client(c); }
const call = async p => { try { return await p; } catch (e) { if (/InvalidParameter|InvalidImage|ImageTooLarge/.test(e.code || '')) throw fail('No clear face in the picture. Look at the camera in good light and try again.', 422); console.error('Face check', e.code || '', e.message); throw fail(/AccessDenied/.test(e.code || '') ? 'The AWS user is not allowed to use Rekognition. Allow CompareFaces and DetectFaces for it.' : 'The face service did not answer. Try again.', 502); } };
async function enrol(a, u, file, consent) {
  const data = image(file); if (consent !== true) throw fail('Confirm that the employee agrees', 400, { consent: 'Confirm that the employee agrees' }); const ai = await open(a.colid), r = await call(ai.detectFaces({ Image: { Bytes: data } }).promise()), n = r.FaceDetails?.length || 0;
  if (n !== 1) throw fail(n ? 'There is more than one face in the picture' : 'No clear face in the picture', 422, { image: n ? 'There is more than one face in the picture' : 'No clear face in the picture' });
  await Face.updateOne({ colid: a.colid, empid: u.empid }, { $set: { image: data, mime: data[0] === 0x89 ? 'image/png' : 'image/jpeg', size: data.length, consent: true, user: a.email } }, { upsert: true });
}
async function same(a, u, file, threshold) {
  const data = image(file), saved = await Face.findOne({ colid: a.colid, empid: u.empid }).lean(); if (!saved) throw fail(`No face picture is saved for ${u.employee}. HR can add it in HR Attendance dashboard new.`, 409);
  const ai = await open(a.colid), bytes = Buffer.isBuffer(saved.image) ? saved.image : Buffer.from(saved.image.buffer), r = await call(ai.compareFaces({ SourceImage: { Bytes: bytes }, TargetImage: { Bytes: data }, SimilarityThreshold: threshold, QualityFilter: 'AUTO' }).promise());
  if ((r.FaceMatches?.length || 0) + (r.UnmatchedFaces?.length || 0) > 1) throw fail('Only one person should be in the picture', 422); const m = r.FaceMatches?.[0]; if (!m || m.Similarity < threshold) throw fail(`The face does not match ${u.employee}. Attendance was not marked.`, 422); return Math.round(m.Similarity);
}
module.exports = { deps, ready, enrol, same };

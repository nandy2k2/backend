const router = require('express').Router();
const jwt = require('jsonwebtoken');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const JSZip = require('jszip');
const backup = require('../services/dbBackup');
const active = new Set();
const pages = ['/settings-db-backup', '/menu-system/db-backup'];
router.use(async (req, res, next) => {
  try {
    const token = jwt.verify((req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
    if (token.purpose) return res.sendStatus(401);
    const actor = await require('../services/linkedInstitutionSession').actor(token);
    if (!actor || /^Student$/i.test(actor.role)) return res.sendStatus(403);
    // DB backup (Settings) and DB Backup new (Menu System) use this API. One allowed page is enough.
    let open = false;
    for (const page of pages) {
      if (!/^(All|Sysadmin)$/i.test(actor.role) && !await require('../Models/menuaccessds').exists({ colid: actor.colid, role: actor.role, path: page, access: 'Allow' }) && !await require('../services/additionalAccess').hasPage(actor, page)) continue;
      if (!/^Sysadmin$/i.test(actor.role) && await require('../Models/userPageExclusion').exists({ colid: actor.colid, userid: actor._id, role: actor.role, denied: page })) continue;
      open = true; break;
    }
    if (!open) return res.sendStatus(403);
    req.actor = actor; next();
  } catch { res.status(401).json({ message: 'Please log in again' }); }
});
router.post('/download', async (req, res) => {
  const colid = Number(req.actor.colid);
  if (!Number.isSafeInteger(colid) || colid <= 0) return res.status(400).json({ message: 'Invalid institution' });
  if (active.has(colid)) return res.status(409).json({ message: 'A backup for this institution is already running. Please wait.' });
  active.add(colid);
  const controller = new AbortController();
  const cancel = () => { if (!res.writableFinished) controller.abort(); };
  req.on('aborted', cancel); res.on('close', cancel);
  let directory;
  try {
    directory = await fsp.mkdtemp(path.join(os.tmpdir(), 'campus-db-backup-'));
    const startedAt = new Date().toISOString(), files = [];
    for (const dataset of backup.datasets) files.push(await backup.exportDataset(dataset, directory, colid, controller.signal));
    if (controller.signal.aborted) return;
    const manifest = { format: 'SQLite SQL / canonical MongoDB Extended JSON', version: 1, colid, startedAt, finishedAt: new Date().toISOString(), exportedBy: req.actor.email, consistentSnapshot: false, files };
    const zip = new JSZip();
    for (const file of files) zip.file(file.filename, fs.createReadStream(path.join(directory, file.filename)));
    zip.file('manifest.json', JSON.stringify(manifest, null, 2)); zip.file('README.txt', backup.readme);
    const filename = `db-backup-colid-${colid}-${startedAt.replace(/[:.]/g, '-')}.zip`;
    res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store', 'Access-Control-Expose-Headers': 'Content-Disposition' });
    await pipeline(zip.generateNodeStream({ type: 'nodebuffer', streamFiles: true, compression: 'DEFLATE', compressionOptions: { level: 6 } }), res, { signal: controller.signal });
  } catch (error) {
    if (!controller.signal.aborted) {
      if (!res.headersSent) { res.removeHeader('Content-Disposition'); res.removeHeader('Content-Type'); res.status(500).json({ message: 'Backup could not be completed. No source records were changed. Please try again or contact the administrator.' }); }
      else res.destroy(error);
    }
  } finally {
    req.off('aborted', cancel); res.off('close', cancel);
    if (directory) await fsp.rm(directory, { recursive: true, force: true }).catch(() => {});
    active.delete(colid);
  }
});
module.exports = router;

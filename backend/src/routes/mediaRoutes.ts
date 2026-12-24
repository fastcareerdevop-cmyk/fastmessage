import { randomBytes } from 'crypto';
import { Router } from 'express';
import multer from 'multer';
import { sqlQuery } from '../config/db.js';
import { authenticate, requireAdmin } from '../middleware/auth.js';

// Header images for WhatsApp templates. Kept in the database because a new deploy can clear files on disk.
const router = Router();
const LIMIT = 5 * 1024 * 1024;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: LIMIT, files: 1 } }).single('file');

const typeOf = (data: Buffer) =>
  data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? 'jpg'
    : data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'png' : null;

router.post('/', authenticate, requireAdmin, (req, res, next) => {
  upload(req, res, async (problem) => {
    try {
      const type = !problem && req.file ? typeOf(req.file.buffer) : null;
      if (!type) {
        res.status(400).json({ success: false, message: 'Choose a JPG or PNG image under 5 MB.' });
        return;
      }
      await sqlQuery(`CREATE TABLE IF NOT EXISTS media_files (
        "id" CHAR(32) NOT NULL PRIMARY KEY, "type" VARCHAR(8) NOT NULL, "data" MEDIUMBLOB NOT NULL,
        "createdAt" DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3))`);
      const id = randomBytes(16).toString('hex');
      await sqlQuery('INSERT INTO media_files ("id", "type", "data") VALUES ($1, $2, $3)', [id, type, req.file!.buffer]);
      res.json({ success: true, path: `/api/media/${id}.${type}` });
    } catch (err) { next(err); }
  });
});

// Public: WhatsApp downloads the image from here. The random name is the only way to find it.
router.get('/:name', async (req, res) => {
  const id = /^([a-f0-9]{32})\.(jpg|png)$/.exec(req.params.name)?.[1];
  const rows = id ? await sqlQuery('SELECT "type", "data" FROM media_files WHERE "id" = $1', [id]).then((r) => r.rows).catch(() => []) : [];
  if (!rows.length) { res.status(404).json({ success: false, message: 'Not found' }); return; }
  res.set({ 'Content-Type': rows[0].type === 'png' ? 'image/png' : 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, immutable',
    'Cross-Origin-Resource-Policy': 'cross-origin' });
  res.send(rows[0].data);
});

export default router;

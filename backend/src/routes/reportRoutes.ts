import { Router } from 'express';
import { authenticate, requireAdmin } from '../middleware/auth.js';
import { messageReport, REPORT_TABLES } from '../services/messageReport.js';
import { startSync, stopSync, syncState } from '../services/teleobiSync.js';

const router = Router();
router.use(authenticate, requireAdmin);

const whole = (value: unknown, max: number, fallback: number) => Math.min(max, Math.max(1, Math.floor(Number(value)) || fallback));

const day = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? '')) && !Number.isNaN(Date.parse(String(value))) ? String(value) : '');

router.get('/messages', async (req, res, next) => {
  try {
    res.json({ success: true, ...(await messageReport({
      campaignId: String(req.query.campaignId || ''), status: String(req.query.status || ''), search: String(req.query.search || '').trim(),
      table: REPORT_TABLES.includes(String(req.query.table)) ? String(req.query.table) : '', from: day(req.query.from), to: day(req.query.to),
      page: whole(req.query.page, 1e6, 1), limit: whole(req.query.limit, 1000, 50) })) });
  } catch (err) { next(err); }
});

// Starts reading replies and statuses from Teleobi, or joins the run that is already going. The page asks for the progress below.
router.post('/messages/check', async (req, res, next) => {
  try {
    if (req.body?.stop === true) await stopSync();
    else await startSync({ campaignId: String(req.body?.campaignId || ''), recent: req.body?.recent === true });
    res.json({ success: true, ...(await syncState()) });
  } catch (err) { next(err); }
});

router.get('/messages/check', async (_req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json({ success: true, ...(await syncState()) });
  } catch (err) { next(err); }
});

export default router;

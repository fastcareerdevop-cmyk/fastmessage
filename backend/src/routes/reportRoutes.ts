import { Router } from 'express';
import { authenticate, requireAdmin } from '../middleware/auth.js';
import { useExportOtp } from '../services/exportOtp.js';
import { messageReport, REPORT_TABLES } from '../services/messageReport.js';
import { startSync, stopSync, syncState } from '../services/teleobiSync.js';

const router = Router();
router.use(authenticate, requireAdmin);

const whole = (value: unknown, max: number, fallback: number) => Math.min(max, Math.max(1, Math.floor(Number(value)) || fallback));

const day = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? '')) && !Number.isNaN(Date.parse(String(value))) ? String(value) : '');

const filters = (from: Record<string, unknown>) => ({
  campaignId: String(from.campaignId || ''), status: String(from.status || ''), search: String(from.search || '').trim(),
  table: REPORT_TABLES.includes(String(from.table)) ? String(from.table) : '', from: day(from.from), to: day(from.to),
});

router.get('/messages', async (req, res, next) => {
  try {
    res.json({ success: true, ...(await messageReport({
      ...filters(req.query), page: whole(req.query.page, 1e6, 1), limit: whole(req.query.limit, 200, 50) })) });
  } catch (err) { next(err); }
});

// Every row for the Excel file, only with the code from the admin's email.
router.post('/messages/export', async (req, res, next) => {
  try {
    await useExportOtp(req.user!.id, req.body?.otp);
    const rows: unknown[] = [];
    for (let page = 1, pages = 1; page <= pages; page++) {
      const part = await messageReport({ ...filters(req.body), page, limit: 1000 });
      rows.push(...part.rows);
      pages = part.totalPages;
    }
    res.set('Cache-Control', 'private, no-store');
    res.json({ success: true, rows });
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

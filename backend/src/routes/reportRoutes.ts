import { Router } from 'express';
import { authenticate, requireAdmin } from '../middleware/auth.js';
import { checkTeleobi, messageReport } from '../services/messageReport.js';

const router = Router();
router.use(authenticate, requireAdmin);

const whole = (value: unknown, max: number, fallback: number) => Math.min(max, Math.max(1, Math.floor(Number(value)) || fallback));

router.get('/messages', async (req, res, next) => {
  try {
    res.json({ success: true, ...(await messageReport({
      campaignId: String(req.query.campaignId || ''), status: String(req.query.status || ''), search: String(req.query.search || '').trim(),
      page: whole(req.query.page, 1e6, 1), limit: whole(req.query.limit, 1000, 50) })) });
  } catch (err) { next(err); }
});

router.post('/messages/check', async (req, res, next) => {
  try {
    const result = await checkTeleobi(String(req.body?.campaignId || ''), String(req.body?.after || ''), req.body?.recent === true);
    if ('error' in result) res.status(502).json({ success: false, message: result.error });
    else res.json({ success: true, ...result });
  } catch (err) { next(err); }
});

export default router;

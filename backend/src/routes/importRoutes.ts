import { Router } from 'express';
import { ZodError } from 'zod';
import { authenticate, requireAdmin } from '../middleware/auth.js';
import { addRows, deleteRows, deleteRowsSchema, IMPORT_TABLES, listRows, undoUpload, uploadIdSchema } from '../services/importService.js';

const router = Router();
router.use(authenticate, requireAdmin);

router.get('/', (_req, res) => {
  const all = Object.entries(IMPORT_TABLES).map(([key, t]) => ({
    key, label: t.label, columns: t.columns.map(([k, label, type, aliases = []]) => ({ key: k, label, type, aliases })) }));
  res.json({ success: true, tables: all.filter((t) => t.key !== 'excel_upload'), excelUpload: all.find((t) => t.key === 'excel_upload') });
});

router.param('table', (_req, res, next, table) => {
  if (Object.hasOwn(IMPORT_TABLES, table)) next();
  else res.status(404).json({ success: false, message: 'Unknown table' });
});

router.get('/:table', async (req, res, next) => {
  try {
    const page = Math.min(1e6, Math.max(1, Math.floor(Number(req.query.page)) || 1));
    res.json({ success: true, ...(await listRows(req.params.table, String(req.query.search || '').trim(), page)) });
  } catch (err) { next(err); }
});

router.post('/:table/rows', async (req, res, next) => {
  try {
    res.json({ success: true, ...(await addRows(req.params.table, req.body)) });
  } catch (err) {
    if (err instanceof ZodError) res.status(400).json({ success: false, message: 'Some values could not be saved', errors: err.issues.slice(0, 5) });
    else next(err);
  }
});

router.post('/:table/delete', async (req, res, next) => {
  try {
    const parsed = deleteRowsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: 'Invalid delete request' });
      return;
    }
    const result = await deleteRows(req.params.table, parsed.data);
    if ('changed' in result) res.status(409).json({ success: false, message: 'The list has changed, so nothing was deleted. Check the rows and try again.' });
    else res.json({ success: true, ...result });
  } catch (err) { next(err); }
});

router.delete('/:table/uploads/:uploadId', async (req, res, next) => {
  try {
    res.json({ success: true, ...(await undoUpload(req.params.table, uploadIdSchema.parse(req.params.uploadId))) });
  } catch (err) { next(err); }
});

export default router;

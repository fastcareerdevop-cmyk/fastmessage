import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requireAdmin } from '../middleware/auth.js';
import { getUserById, loginUser } from '../services/authService.js';
import { sendExportOtp } from '../services/exportOtp.js';

const router = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

router.post('/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: 'Valid email and password are required',
        errors: parsed.error.flatten(),
      });
      return;
    }

    const result = await loginUser(parsed.data.email, parsed.data.password);
    if (!result) {
      res.status(401).json({ success: false, message: 'Invalid email or password' });
      return;
    }

    res.json({ success: true, token: result.token, user: result.user });
  } catch (err) {
    next(err);
  }
});

router.get('/me', authenticate, async (req, res, next) => {
  try {
    const user = await getUserById(req.user!.id);
    if (!user) {
      res.status(404).json({ success: false, message: 'User not found' });
      return;
    }
    res.json({ success: true, user });
  } catch (err) {
    next(err);
  }
});

// Emails the signed-in admin the code that an Excel download asks for.
router.post('/export-otp', authenticate, requireAdmin, async (req, res, next) => {
  try {
    res.json({ success: true, ...(await sendExportOtp(req.user!.id)) });
  } catch (err) {
    next(err);
  }
});

export default router;

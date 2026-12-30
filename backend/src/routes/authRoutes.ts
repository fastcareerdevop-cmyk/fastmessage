import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requireAdmin } from '../middleware/auth.js';
import { checkPassword, getUserById, readLoginStep, signLoginStep, startSession } from '../services/authService.js';
import { sendOtp, useOtp } from '../services/otp.js';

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

    const user = await checkPassword(parsed.data.email, parsed.data.password);
    if (!user) {
      res.status(401).json({ success: false, message: 'Invalid email or password' });
      return;
    }

    // Only for when email is broken: LOGIN_OTP=off on the server lets the admin in to repair the SMTP details.
    if (process.env.LOGIN_OTP?.trim().toLowerCase() === 'off') {
      res.json({ success: true, ...(await startSession(user.id)) });
      return;
    }
    res.json({ success: true, otpRequired: true, step: signLoginStep(user.id), ...(await sendOtp('login', user.id)) });
  } catch (err) {
    next(err);
  }
});

// The second half of the login: the code from the email.
router.post('/login/verify', async (req, res, next) => {
  try {
    const userId = readLoginStep(req.body?.step);
    if (!userId) {
      res.status(400).json({ success: false, message: 'This login took too long. Enter your password again.' });
      return;
    }
    await useOtp('login', userId, req.body?.otp);
    const session = await startSession(userId);
    if (!session) {
      res.status(403).json({ success: false, message: 'This admin account is not active' });
      return;
    }
    res.json({ success: true, ...session });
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
    res.json({ success: true, ...(await sendOtp('export', req.user!.id)) });
  } catch (err) {
    next(err);
  }
});

export default router;

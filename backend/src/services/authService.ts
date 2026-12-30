import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { getPrisma } from '../config/db.js';
import { signAuthToken } from '../middleware/auth.js';

// Proves that the password was right while the emailed code is awaited. It has its own key, so it never works as a login token.
const STEP_KEY = env.jwtSecret + ':login-otp';
export const signLoginStep = (userId: string) => jwt.sign({ id: userId }, STEP_KEY, { expiresIn: '10m' });
export function readLoginStep(token: unknown): string | null {
  try { return String((jwt.verify(String(token), STEP_KEY) as { id: string }).id); } catch { return null; }
}

export async function checkPassword(email: string, password: string) {
  const prisma = getPrisma();
  const normalizedEmail = email.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (!user || !user.isActive) {
    return null;
  }

  return (await bcrypt.compare(password, user.password)) ? user : null;
}

export async function startSession(userId: string) {
  const user = await getPrisma().user.findUnique({ where: { id: userId } });
  if (!user || !user.isActive) return null;

  const authUser = {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    role: user.role,
  };

  const token = signAuthToken(authUser);
  return { token, user: authUser };
}

export async function getUserById(id: string) {
  const prisma = getPrisma();
  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      role: true,
      isActive: true,
      createdAt: true,
    },
  });
  return user;
}

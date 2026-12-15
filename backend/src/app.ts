import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';
import authRoutes from './routes/authRoutes.js';
import campaignRoutes from './routes/campaignRoutes.js';

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: [
        'https://fastmessage-ten.vercel.app',
        env.frontendUrl.trim().replace(/\/+$/, ''),
        'http://localhost:5173',
        'http://127.0.0.1:5173',
      ],
      credentials: true,
    })
  );
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true }));
  if (env.nodeEnv !== 'test') {
    app.use(morgan('dev'));
  }

  app.get('/api/health', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true, service: 'fastmessage-backend', timestamp: new Date().toISOString(),
      teleobiCatalogRoute: true,
      revision: process.env.RENDER_GIT_COMMIT?.slice(0, 7),
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/campaigns', campaignRoutes);

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    console.error('API Error:', err);
    const status = err?.status || 500;
    res.status(status).json({
      success: false,
      message: err?.message || 'Internal Server Error',
    });
  });

  return app;
}

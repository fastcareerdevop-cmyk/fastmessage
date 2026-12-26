import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import fs from 'fs';
import path from 'path';
import { env } from './config/env.js';
import authRoutes from './routes/authRoutes.js';
import campaignRoutes from './routes/campaignRoutes.js';
import importRoutes from './routes/importRoutes.js';
import reportRoutes from './routes/reportRoutes.js';
import mediaRoutes from './routes/mediaRoutes.js';

export function createApp() {
  const app = express();

  // Email template previews can show images from other sites.
  app.use(helmet({ contentSecurityPolicy: { directives: { 'img-src': ["'self'", 'data:', 'blob:', 'https:'] } } }));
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
  app.use('/api/imports', importRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/media', mediaRoutes);

  // Serve the built admin panel from this server when it exists, so one domain runs both.
  const webDir = path.resolve(__dirname, '../../frontend/dist');
  if (fs.existsSync(path.join(webDir, 'index.html'))) {
    app.use('/api', (_req, res) => {
      res.status(404).json({ success: false, message: 'Not found' });
    });
    app.use('/assets', express.static(path.join(webDir, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
    app.use(express.static(webDir, { index: false }));
    app.get('*', (_req, res) => {
      res.set('Cache-Control', 'no-cache');
      res.sendFile(path.join(webDir, 'index.html'));
    });
  }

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

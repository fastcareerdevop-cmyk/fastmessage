import { env } from './config/env.js';
import { closeDatabase, initDatabase } from './config/db.js';
import { createApp } from './app.js';
import { initQueueWorker, stopQueueWorker } from './services/queueService.js';
import { startTapWatcher, stopTapWatcher } from './services/tapFlows.js';

async function bootstrap() {
  await initDatabase();
  await initQueueWorker();
  startTapWatcher();

  const app = createApp();
  const server = app.listen(env.port, () => {
    console.log(`FastMessage API server listening on http://localhost:${env.port}`);
  });

  const shutdown = async () => {
    console.log('Shutting down gracefully...');
    server.close();
    stopTapWatcher();
    await stopQueueWorker();
    await closeDatabase();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

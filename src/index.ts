import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import { DatabaseService } from './services/database';
import { ContentSyncService } from './services/content-sync';
import { AuthService } from './services/auth';
import { createAuthMiddleware } from './middleware/auth';
import { createApiRouter } from './routes/api';
import { logger } from './utils/logger';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use(express.static(path.join(__dirname, '../public')));
app.use(express.static(path.join(__dirname, '../dist')));

async function startServer() {
  try {
    logger.info('Starting EmbyConnect server...');

    const db = await DatabaseService.create(process.env.DATABASE_PATH);

    const authService = new AuthService(
      db,
      process.env.JWT_SECRET || 'default-secret-change-me'
    );

    await authService.initialize(
      process.env.ADMIN_USERNAME || 'admin',
      process.env.ADMIN_PASSWORD || 'changeme'
    );

    const contentSync = new ContentSyncService(
      process.env.EMBY1_URL!,
      process.env.EMBY1_API_KEY!,
      process.env.EMBY2_URL!,
      process.env.EMBY2_API_KEY!,
      db
    );
    try {
      await contentSync.initialize();
    } catch (error) {
      logger.error('Content sync initialization failed; continuing in degraded mode.', error);
    }

    // Auto-sync disabled - using new live search system
    // if (process.env.ENABLE_AUTO_SYNC === 'true') {
    //   const syncInterval = parseInt(process.env.SYNC_INTERVAL_MINUTES || '30');
    //   contentSync.startAutoSync(syncInterval);
    // }
    
    // Clean up any orphaned Azure mounts on startup
    try {
      const AzureStorageMount = require('./services/azure-storage-mount').AzureStorageMount;
      const azureMount = new AzureStorageMount();
      await azureMount.cleanupOrphanedMounts();
      logger.info('Cleaned up orphaned Azure mounts on startup');
    } catch (error) {
      logger.error('Failed to cleanup orphaned mounts on startup:', error);
    }

    const authMiddleware = createAuthMiddleware(authService);

    const apiRouter = createApiRouter(contentSync, db, authService, authMiddleware);
    app.use('/api', apiRouter);

    app.get('*', (_, res) => {
      res.sendFile(path.join(__dirname, '../dist/index.html'));
    });

    process.on('SIGINT', () => {
      logger.info('Shutting down gracefully...');
      contentSync.stopAutoSync();
      db.close().catch((closeError) => {
        logger.error('Error closing database connection during shutdown', closeError);
      });
      process.exit(0);
    });

    app.listen(PORT, () => {
      logger.info(`EmbyConnect server running on port ${PORT}`);
      logger.info(`Admin dashboard: http://localhost:${PORT}`);
    });
  } catch (error) {
    logger.error('Failed to start server', error);
    process.exit(1);
  }
}

startServer();

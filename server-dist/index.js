"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const dotenv_1 = __importDefault(require("dotenv"));
const path_1 = __importDefault(require("path"));
const database_1 = require("./services/database");
const content_sync_1 = require("./services/content-sync");
const auth_1 = require("./services/auth");
const auth_2 = require("./middleware/auth");
const api_1 = require("./routes/api");
const logger_1 = require("./utils/logger");
dotenv_1.default.config();
const app = (0, express_1.default)();
const PORT = process.env.PORT || 3000;
app.use((0, cors_1.default)());
app.use(express_1.default.json({ limit: '50mb' }));
app.use(express_1.default.urlencoded({ limit: '50mb', extended: true }));
app.use(express_1.default.static(path_1.default.join(__dirname, '../dist')));
async function startServer() {
    try {
        logger_1.logger.info('Starting EmbyConnect server...');
        const db = new database_1.DatabaseService(process.env.DATABASE_PATH);
        const authService = new auth_1.AuthService(db, process.env.JWT_SECRET || 'default-secret-change-me');
        await authService.initialize(process.env.ADMIN_USERNAME || 'admin', process.env.ADMIN_PASSWORD || 'changeme');
        const contentSync = new content_sync_1.ContentSyncService(process.env.EMBY1_URL, process.env.EMBY1_API_KEY, process.env.EMBY2_URL, process.env.EMBY2_API_KEY, db);
        try {
            await contentSync.initialize();
        }
        catch (error) {
            logger_1.logger.error('Content sync initialization failed; continuing in degraded mode.', error);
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
            logger_1.logger.info('Cleaned up orphaned Azure mounts on startup');
        }
        catch (error) {
            logger_1.logger.error('Failed to cleanup orphaned mounts on startup:', error);
        }
        const authMiddleware = (0, auth_2.createAuthMiddleware)(authService);
        const apiRouter = (0, api_1.createApiRouter)(contentSync, db, authService, authMiddleware);
        app.use('/api', apiRouter);
        app.get('*', (_, res) => {
            res.sendFile(path_1.default.join(__dirname, '../dist/index.html'));
        });
        process.on('SIGINT', () => {
            logger_1.logger.info('Shutting down gracefully...');
            contentSync.stopAutoSync();
            db.close();
            process.exit(0);
        });
        app.listen(PORT, () => {
            logger_1.logger.info(`EmbyConnect server running on port ${PORT}`);
            logger_1.logger.info(`Admin dashboard: http://localhost:${PORT}`);
        });
    }
    catch (error) {
        logger_1.logger.error('Failed to start server', error);
        process.exit(1);
    }
}
startServer();
//# sourceMappingURL=index.js.map
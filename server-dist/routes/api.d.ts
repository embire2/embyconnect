import { Router } from 'express';
import { ContentSyncService } from '../services/content-sync';
import { DatabaseService } from '../services/database';
import { AuthService } from '../services/auth';
export declare function createApiRouter(contentSync: ContentSyncService, db: DatabaseService, authService: AuthService, authMiddleware: any): Router;
//# sourceMappingURL=api.d.ts.map
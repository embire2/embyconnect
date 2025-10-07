import { DatabaseService } from './database';
import { EmbyItem } from '../types/emby';
import { DownloadManager } from './download-manager';
export interface SyncConflict {
    item: EmbyItem;
    existsOnEmby2: boolean;
    emby2Item?: EmbyItem;
    recommendation: 'skip' | 'proxy' | 'replace';
}
export interface SyncPlan {
    itemsToProxy: EmbyItem[];
    itemsToSkip: EmbyItem[];
    conflicts: SyncConflict[];
}
export declare class SmartSyncService {
    private emby1;
    private emby2;
    private db;
    downloadManager: DownloadManager;
    constructor(emby1Url: string, emby1ApiKey: string, emby2Url: string, emby2ApiKey: string, db: DatabaseService);
    /**
     * Check if content exists on Emby 2 and create a sync plan
     */
    createSyncPlan(itemsToSync: string[]): Promise<SyncPlan>;
    /**
     * Find matching content on Emby 2
     */
    private findOnEmby2;
    /**
     * Find a series on Emby 2 by name
     */
    private findSeriesOnEmby2;
    /**
     * Execute the sync plan - download content for non-duplicate items
     */
    executeSyncPlan(plan: SyncPlan & {
        targetLibraryId?: string;
        targetLibraryName?: string;
    }, targetDrive?: string): Promise<void>;
    /**
     * Ensure the proxy library exists on Emby 2
     */
    private ensureProxyLibrary;
    /**
     * Stream content from Emby 1 through our proxy
     */
    proxyStream(itemId: string): Promise<string>;
    /**
     * Get metadata for proxied content
     */
    getProxyMetadata(itemId: string): Promise<EmbyItem>;
    /**
     * Get download statistics
     */
    getDownloadStats(): import("./download-manager").DownloadStats;
    /**
     * Get download job history
     */
    getDownloadHistory(limit?: number): import("./download-manager").DownloadJob[];
    /**
     * Get active downloads
     */
    getActiveDownloads(): any[];
    /**
     * Cancel a download
     */
    cancelDownload(jobId: string): Promise<void>;
    /**
     * Retry failed downloads
     */
    retryFailedDownloads(): Promise<void>;
    /**
     * Retry a single download
     */
    retrySingleDownload(jobId: string): Promise<void>;
}
//# sourceMappingURL=smart-sync.d.ts.map
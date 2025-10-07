import { DatabaseService } from './database';
export declare class ContentSyncService {
    private emby1;
    private emby2;
    private db;
    private syncTask;
    private isSyncing;
    private isDiscovering;
    constructor(emby1Url: string, emby1ApiKey: string, emby2Url: string, emby2ApiKey: string, db: DatabaseService);
    initialize(): Promise<void>;
    private ensureProxyLibraries;
    discoverContent(libraryId?: string, force?: boolean): Promise<void>;
    private discoverLibraryContent;
    private processDiscoveredItem;
    syncEnabledContent(): Promise<void>;
    private syncSingleItem;
    private createProxyPath;
    toggleContentSync(contentId: string): Promise<void>;
    toggleSeriesSync(seriesId: string, enabled: boolean): Promise<void>;
    toggleSeasonSync(seasonId: string, enabled: boolean): Promise<void>;
    getProxyUrl(emby1ItemId: string, mediaType: 'stream' | 'image', imageType?: string): Promise<string | null>;
    startAutoSync(intervalMinutes?: number): void;
    stopAutoSync(): void;
}
//# sourceMappingURL=content-sync.d.ts.map
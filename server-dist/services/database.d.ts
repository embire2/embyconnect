import Database from 'better-sqlite3';
export interface SyncedContent {
    id: string;
    emby1_item_id: string;
    emby2_item_id?: string;
    name: string;
    type: string;
    library_id?: string;
    parent_id?: string;
    series_id?: string;
    season_id?: string;
    path?: string;
    metadata: string;
    is_synced: boolean;
    is_enabled: boolean;
    last_synced?: string;
    created_at: string;
    updated_at: string;
    season_count?: number;
    episode_count?: number;
    premiere_date?: string;
    target_library_name?: string;
}
export interface SyncJob {
    id: string;
    status: 'pending' | 'running' | 'completed' | 'failed';
    started_at?: string;
    completed_at?: string;
    items_processed: number;
    items_total: number;
    error_message?: string;
    created_at: string;
}
export interface AdminUser {
    id: string;
    username: string;
    password_hash: string;
    created_at: string;
    last_login?: string;
}
export interface CustomDrive {
    id: number;
    name: string;
    path: string;
    type: 'network' | 'gdrive' | 'local' | 'custom';
    created_at: string;
}
export declare class DatabaseService {
    private db;
    constructor(dbPath?: string);
    private initializeTables;
    getAllSyncedContent(): SyncedContent[];
    getSyncedContentCount(): number;
    getSyncedContentPaginated(limit: number, offset: number): SyncedContent[];
    getCustomDrives(): CustomDrive[];
    getCustomDriveById(id: number): CustomDrive | null;
    createCustomDrive(name: string, drivePath: string, type?: CustomDrive['type']): CustomDrive;
    deleteCustomDrive(id: number): boolean;
    getSeriesWithCounts(): any[];
    getSeasonsForSeries(seriesId: string): SyncedContent[];
    getEpisodesForSeason(seasonId: string): SyncedContent[];
    getMoviesSorted(): SyncedContent[];
    toggleSeriesEnabled(seriesId: string, enabled: boolean): void;
    toggleSeasonEnabled(seasonId: string, enabled: boolean): void;
    getSyncedContentByEmby1Id(emby1ItemId: string): SyncedContent | undefined;
    getSyncedContentByEmby2Id(emby2ItemId: string): SyncedContent | undefined;
    getEnabledContent(): SyncedContent[];
    searchContent(query: string): SyncedContent[];
    upsertSyncedContent(content: Partial<SyncedContent> & {
        emby1_item_id: string;
    }): void;
    updateContentSyncStatus(emby1ItemId: string, isSynced: boolean, emby2ItemId?: string): void;
    toggleContentEnabled(id: string): void;
    deleteContent(id: string): void;
    createSyncJob(): string;
    updateSyncJob(id: string, updates: Partial<SyncJob>): void;
    getLatestSyncJob(): SyncJob | undefined;
    getSyncJobs(limit?: number): SyncJob[];
    getAdminUser(username: string): AdminUser | undefined;
    createAdminUser(username: string, passwordHash: string): void;
    updateAdminLastLogin(username: string): void;
    getSetting(key: string): string | undefined;
    setSetting(key: string, value: string): void;
    getMovieLibraries(): any[];
    getSelectedMovieLibraries(): any[];
    upsertMovieLibrary(libraryId: string, libraryName: string, isSelected?: boolean): void;
    updateMovieLibrarySelection(libraryId: string, isSelected: boolean): void;
    cacheLatestMovies(movies: any[]): void;
    getLatestMoviesCache(limit?: number): any[];
    updateMovieEmby2Status(emby1ItemId: string, isOnEmby2: boolean, emby2ItemId?: string): void;
    searchLatestMovies(query: string): any[];
    close(): void;
    getDB(): Database.Database;
}
//# sourceMappingURL=database.d.ts.map
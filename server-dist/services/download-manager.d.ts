import { EventEmitter } from 'events';
import { DatabaseService } from './database';
import { DriveManager } from './drive-manager';
export interface DownloadJob {
    id: string;
    itemId: string;
    itemName: string;
    seriesName?: string;
    seriesId?: string;
    seasonNumber?: number;
    episodeNumber?: number;
    sourceUrl: string;
    targetPath: string;
    targetDrive?: string;
    targetDriveName?: string;
    libraryId?: string;
    libraryName?: string;
    libraryType?: string;
    fileSize?: number;
    downloadedBytes: number;
    status: 'pending' | 'downloading' | 'completed' | 'failed' | 'cancelled';
    progress: number;
    speed?: number;
    retryCount: number;
    maxRetries: number;
    error?: string;
    startedAt?: Date;
    completedAt?: Date;
    createdAt: Date;
    updatedAt?: Date;
}
export interface DownloadStats {
    totalJobs: number;
    completedJobs: number;
    failedJobs: number;
    pendingJobs: number;
    activeJobs: number;
    totalBytesDownloaded: number;
    averageSpeed: number;
    successRate: number;
}
export declare class DownloadManager extends EventEmitter {
    private db;
    private emby1;
    private driveManager;
    private activeDownloads;
    private maxConcurrentDownloads;
    private baseMountPath;
    private isProcessing;
    private downloadStats;
    private abortReasons;
    private healthCheckIntervalMs;
    private stallTimeoutMs;
    private metricsSnapshotIntervalMs;
    private lastMetricsLog;
    constructor(db: DatabaseService, emby1Url: string, emby1ApiKey: string);
    private initializeDatabase;
    private loadActiveDownloads;
    private startProcessingLoop;
    private startHealthMonitor;
    private monitorActiveDownloads;
    private handlePotentialStall;
    private logQueueMetrics;
    private processQueue;
    addDownloadJob(itemId: string, itemName: string, seriesName?: string, seasonNumber?: number, episodeNumber?: number, mediaSource?: any, targetDrive?: string, libraryId?: string, libraryName?: string, libraryType?: string, seriesId?: string): Promise<string>;
    private createTargetPath;
    private resolveDriveLabel;
    private sanitizeFilename;
    private getStreamUrl;
    private startDownload;
    private performDownload;
    private calculateSpeed;
    private calculateETA;
    private updateJobStatus;
    private updateJobProgress;
    private updateJobFileSize;
    private incrementRetryCount;
    private updateProgress;
    cancelDownload(jobId: string): Promise<void>;
    getActiveDownloads(): any[];
    getDownloadStats(): DownloadStats;
    getJobHistory(limit?: number): DownloadJob[];
    getJobHistoryPaginated(limit: number, offset: number): {
        items: DownloadJob[];
        total: number;
    };
    getJob(jobId: string): DownloadJob | null;
    retryFailedJobs(): Promise<void>;
    getCompletedJobsBySeries(seriesId: string): DownloadJob[];
    getPreferredDriveForSeries(seriesId: string): {
        drivePath: string;
        driveName?: string;
    } | null;
    retrySingleJob(jobId: string): Promise<void>;
    clearCompletedJobs(): void;
    testNetworkDrive(): Promise<boolean>;
    private logDownloadError;
    private determineErrorType;
    getErrorLogs(limit?: number, jobId?: string): any[];
    getErrorSummary(): any;
    verifyDownload(jobId: string): Promise<{
        valid: boolean;
        reason?: string;
    }>;
    verifyAllDownloads(): Promise<any>;
    getDriveManager(): DriveManager;
}
//# sourceMappingURL=download-manager.d.ts.map
import { EventEmitter } from 'events';
import fs from 'fs';
import { DatabaseService } from './database';
interface TransferTask {
    source: string;
    destination: string;
    relativePath: string;
    size: number;
    isDirectory?: boolean;
    skipCopy?: boolean;
}
export interface TransferJob {
    id: string;
    sourcePath: string;
    destinationPath: string;
    sourceMount: string;
    destinationMount: string;
    type: 'file' | 'folder';
    size?: number;
    status: 'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled' | 'stalled';
    progress: number;
    bytesTransferred: number;
    totalBytes: number;
    speed: string;
    eta: string;
    startTime?: Date;
    endTime?: Date;
    error?: string;
    process?: never;
    currentFile?: string;
    filesTransferred: number;
    totalFiles: number;
    operation?: 'copy' | 'move';
    lastProgressAt?: number;
    stalledAt?: Date;
    resumeRequested?: boolean;
    attemptCount?: number;
    stalledReason?: string;
    plan: TransferTask[];
    currentTaskIndex: number;
    completedBytes: number;
    planBytes: number;
    skippedFiles: number;
    activeReadStream?: fs.ReadStream | null;
    activeWriteStream?: fs.WriteStream | null;
    cancelRequested?: boolean;
    pauseRequested?: boolean;
    speedSampleBytes?: number;
    speedSampleTimestamp?: number;
    planReady?: boolean;
    zombieNotified?: boolean;
}
export interface DriveMount {
    name: string;
    type: 'gdrive' | 's3' | 'azure' | 'smb';
    mountPath: string;
    remoteName: string;
    isActive: boolean;
    totalSpace?: number;
    usedSpace?: number;
    freeSpace?: number;
}
export interface FileItem {
    name: string;
    path: string;
    type: 'file' | 'folder';
    size: number;
    modTime: string;
    mimeType?: string;
}
export declare class FileTransferService extends EventEmitter {
    private transfers;
    private maxConcurrentTransfers;
    private activeTransfers;
    private transferQueue;
    private mounts;
    private mountPrefix;
    private db?;
    private readonly stallThresholdMs;
    private readonly stallCheckIntervalMs;
    private readonly zombieGracePeriodMs;
    constructor(db?: DatabaseService);
    private initializeService;
    private startStallMonitor;
    private detectStalledTransfers;
    /**
     * Refresh only File Explorer mounts (with prefix)
     */
    /**
     * Mount a Google Drive
     */
    mountGoogleDrive(name: string, remoteName: string, mountPath: string): Promise<boolean>;
    /**
     * Mount an S3-compatible storage
     */
    mountS3Storage(name: string, endpoint: string, accessKey: string, secretKey: string, bucket: string, mountPath: string): Promise<boolean>;
    /**
     * Unmount a drive
     */
    unmountDrive(remoteName: string): Promise<boolean>;
    /**
     * List files in a directory
     */
    listFiles(mountPath: string, subPath?: string): Promise<FileItem[]>;
    /**
     * Create a transfer job
     */
    createTransfer(sourcePath: string, destinationPath: string, sourceMount: string, destinationMount: string, operation?: 'copy' | 'move'): Promise<string>;
    /**
     * Process the transfer queue
     */
    private processQueue;
    /**
     * Start a transfer
     */
    private startTransfer;
    private buildTransferPlan;
    private runNextTask;
    private transferSingleFile;
    private updateJobProgress;
    private auditSourceCleanup;
    private finalizeCancelledJob;
    private finalizePausedJob;
    private finalizeStalledJob;
    private formatBytes;
    private formatSpeed;
    private formatEta;
    private removeEmptyParents;
    /**
     * Pause a transfer
    */
    pauseTransfer(jobId: string): Promise<void>;
    /**
     * Resume a paused transfer
    */
    resumeTransfer(jobId: string): Promise<void>;
    /**
     * Cancel a transfer
    */
    cancelTransfer(jobId: string): Promise<void>;
    /**
     * Get all transfers
     */
    getTransfers(): TransferJob[];
    /**
     * Get a specific transfer
     */
    getTransfer(jobId: string): TransferJob | undefined;
    /**
     * Clear completed transfers
     */
    clearCompleted(): void;
    /**
     * Get all mounts
     */
    getMounts(): DriveMount[];
    /**
     * Refresh mount list - only shows File Explorer mounts
     */
    refreshMounts(): Promise<void>;
    private loadConfiguredMountDefinitions;
    private loadConfiguredMountsFromDb;
    private loadConfiguredMountsFromRclone;
    private formatDisplayName;
    private mapMountType;
    private mapRemoteType;
    /**
     * Update mount statistics
     */
    private updateMountStats;
    /**
     * Unmount a drive
     */
    unmount(name: string): Promise<boolean>;
}
export {};
//# sourceMappingURL=file-transfer-service.d.ts.map
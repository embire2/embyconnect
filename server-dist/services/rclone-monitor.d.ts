export interface RcloneMountStatus {
    mountPoint: string;
    remoteName: string;
    remoteFolder: string;
    status: 'mounted' | 'error' | 'unmounted';
    mountType?: string;
    size?: string;
    used?: string;
    available?: string;
    usePercent?: number;
    processInfo?: {
        pid: string;
        cpu: string;
        memory: string;
        uptime: string;
    };
    transferStats?: {
        bytesTransferred: number;
        transferSpeed: string;
        checks: number;
        errors: number;
    };
    cacheStats?: {
        size: string;
        files: number;
        path: string;
    };
}
export interface SystemDiskSpace {
    filesystem: string;
    size: string;
    used: string;
    available: string;
    usePercent: number;
    mountedOn: string;
}
export declare class RcloneMonitorService {
    private vfsCacheDir;
    /**
     * Get status of all rclone mounts
     */
    getMountStatuses(): Promise<RcloneMountStatus[]>;
    /**
     * Parse mount line to extract mount information
     */
    private parseMountLine;
    /**
     * Enrich mount info with additional statistics
     */
    private enrichMountInfo;
    /**
     * Get rclone transfer statistics
     */
    private getRcloneStats;
    /**
     * Get cache statistics for a mount
     */
    private getCacheStats;
    /**
     * Get system disk space information
     */
    getSystemDiskSpace(): Promise<SystemDiskSpace[]>;
    /**
     * Clean up rclone cache
     */
    cleanupCache(olderThanHours?: number): Promise<{
        cleaned: boolean;
        spaceSaved: string;
        filesDeleted: number;
    }>;
    /**
     * Remount a drive
     */
    remountDrive(mountPoint: string): Promise<boolean>;
    /**
     * Get rclone version
     */
    getRcloneVersion(): Promise<string>;
    /**
     * Format bytes per second to readable speed
     */
    private formatSpeed;
    /**
     * Check if cleanup is needed based on disk space
     */
    isCleanupNeeded(thresholdPercent?: number): Promise<boolean>;
}
export default RcloneMonitorService;
//# sourceMappingURL=rclone-monitor.d.ts.map
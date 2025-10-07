"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.RcloneMonitorService = void 0;
const child_process_1 = require("child_process");
const util_1 = require("util");
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const logger_1 = require("../utils/logger");
const execAsync = (0, util_1.promisify)(child_process_1.exec);
class RcloneMonitorService {
    vfsCacheDir = path_1.default.join(process.env.HOME || '/root', '.cache/rclone/vfs');
    /**
     * Get status of all rclone mounts
     */
    async getMountStatuses() {
        try {
            // Get all rclone mounts
            const { stdout: mountOutput } = await execAsync('mount | grep "fuse.rclone"').catch(() => ({ stdout: '' }));
            if (!mountOutput) {
                return [];
            }
            const mounts = [];
            const lines = mountOutput.split('\n').filter(line => line.trim());
            for (const line of lines) {
                const mountInfo = await this.parseMountLine(line);
                if (mountInfo) {
                    // Get additional stats for each mount
                    await this.enrichMountInfo(mountInfo);
                    mounts.push(mountInfo);
                }
            }
            return mounts;
        }
        catch (error) {
            logger_1.logger.error('Failed to get rclone mount statuses:', error);
            return [];
        }
    }
    /**
     * Parse mount line to extract mount information
     */
    async parseMountLine(line) {
        try {
            // Format: remoteName:folder on /mount/path type fuse.rclone (options)
            // Example: gdrive-crime:EmbyLibraryLive/Crime on /mnt/gdrive-crime type fuse.rclone
            // Example: azure-storage:container/folder on /mnt/azure-storage type fuse.rclone
            const match = line.match(/^([^:]+):([^\s]*)\s+on\s+(\S+)\s+type\s+fuse\.rclone/);
            if (!match) {
                logger_1.logger.debug(`Line doesn't match rclone mount pattern: ${line}`);
                return null;
            }
            const [, remoteName, remoteFolder, mountPoint] = match;
            logger_1.logger.info(`Found rclone mount: ${remoteName} at ${mountPoint}`);
            // Determine mount type based on remote name prefix
            let mountType = 'unknown';
            if (remoteName.startsWith('gdrive-')) {
                mountType = 'Google Drive';
            }
            else if (remoteName.startsWith('azure-')) {
                mountType = 'Azure Blob';
            }
            return {
                mountPoint,
                remoteName,
                remoteFolder: remoteFolder || '/',
                status: 'mounted',
                mountType
            };
        }
        catch (error) {
            logger_1.logger.error('Failed to parse mount line:', error);
            logger_1.logger.error('Mount line was:', line);
            return null;
        }
    }
    /**
     * Enrich mount info with additional statistics
     */
    async enrichMountInfo(mountInfo) {
        try {
            // Get disk usage for mount point
            const { stdout: dfOutput } = await execAsync(`df -h "${mountInfo.mountPoint}"`).catch(() => ({ stdout: '' }));
            if (dfOutput) {
                const lines = dfOutput.split('\\n');
                if (lines.length > 1) {
                    const parts = lines[1].split(/\\s+/);
                    if (parts.length >= 5) {
                        mountInfo.size = parts[1];
                        mountInfo.used = parts[2];
                        mountInfo.available = parts[3];
                        mountInfo.usePercent = parseInt(parts[4].replace('%', ''));
                    }
                }
            }
            // Get rclone process info
            const { stdout: psOutput } = await execAsync(`ps aux | grep "rclone mount.*${mountInfo.mountPoint}" | grep -v grep`).catch(() => ({ stdout: '' }));
            if (psOutput) {
                const parts = psOutput.split(/\\s+/);
                if (parts.length >= 11) {
                    mountInfo.processInfo = {
                        pid: parts[1],
                        cpu: parts[2] + '%',
                        memory: parts[3] + '%',
                        uptime: parts[9]
                    };
                }
            }
            // Get transfer stats from rclone rc if available
            await this.getRcloneStats(mountInfo);
            // Get cache stats
            await this.getCacheStats(mountInfo);
        }
        catch (error) {
            logger_1.logger.error('Failed to enrich mount info:', error);
        }
    }
    /**
     * Get rclone transfer statistics
     */
    async getRcloneStats(mountInfo) {
        try {
            // Try to get stats from rclone rc
            const { stdout } = await execAsync('rclone rc core/stats').catch(() => ({ stdout: '' }));
            if (stdout) {
                const stats = JSON.parse(stdout);
                mountInfo.transferStats = {
                    bytesTransferred: stats.bytes || 0,
                    transferSpeed: this.formatSpeed(stats.speed || 0),
                    checks: stats.checks || 0,
                    errors: stats.errors || 0
                };
            }
        }
        catch (error) {
            // RC might not be enabled, that's okay
        }
    }
    /**
     * Get cache statistics for a mount
     */
    async getCacheStats(mountInfo) {
        try {
            const cachePath = path_1.default.join(this.vfsCacheDir, mountInfo.remoteName);
            if (fs_1.default.existsSync(cachePath)) {
                const { stdout: duOutput } = await execAsync(`du -sh "${cachePath}"`).catch(() => ({ stdout: '' }));
                const { stdout: fileCount } = await execAsync(`find "${cachePath}" -type f | wc -l`).catch(() => ({ stdout: '0' }));
                mountInfo.cacheStats = {
                    size: duOutput.split('\\t')[0] || '0',
                    files: parseInt(fileCount.trim()),
                    path: cachePath
                };
            }
        }
        catch (error) {
            logger_1.logger.error('Failed to get cache stats:', error);
        }
    }
    /**
     * Get system disk space information
     */
    async getSystemDiskSpace() {
        try {
            const { stdout } = await execAsync('df -h --output=source,size,used,avail,pcent,target | grep -v tmpfs');
            const lines = stdout.split('\\n').filter(line => line.trim());
            const disks = [];
            // Skip header
            for (let i = 1; i < lines.length; i++) {
                const parts = lines[i].split(/\\s+/);
                if (parts.length >= 6) {
                    disks.push({
                        filesystem: parts[0],
                        size: parts[1],
                        used: parts[2],
                        available: parts[3],
                        usePercent: parseInt(parts[4].replace('%', '')),
                        mountedOn: parts[5]
                    });
                }
            }
            return disks;
        }
        catch (error) {
            logger_1.logger.error('Failed to get system disk space:', error);
            return [];
        }
    }
    /**
     * Clean up rclone cache
     */
    async cleanupCache(olderThanHours = 24) {
        try {
            logger_1.logger.info(`Cleaning rclone cache older than ${olderThanHours} hours`);
            // Get size before cleanup
            const { stdout: sizeBefore } = await execAsync(`du -sh "${this.vfsCacheDir}" 2>/dev/null`).catch(() => ({ stdout: '0\\t' }));
            const beforeSize = sizeBefore.split('\\t')[0];
            // Find and delete old cache files
            const { stdout: filesDeleted } = await execAsync(`find "${this.vfsCacheDir}" -type f -mtime +${olderThanHours / 24} -delete -print | wc -l`).catch(() => ({ stdout: '0' }));
            // Get size after cleanup
            const { stdout: sizeAfter } = await execAsync(`du -sh "${this.vfsCacheDir}" 2>/dev/null`).catch(() => ({ stdout: '0\\t' }));
            const afterSize = sizeAfter.split('\\t')[0];
            logger_1.logger.info(`Cache cleanup complete. Before: ${beforeSize}, After: ${afterSize}, Files deleted: ${filesDeleted.trim()}`);
            return {
                cleaned: true,
                spaceSaved: `${beforeSize} -> ${afterSize}`,
                filesDeleted: parseInt(filesDeleted.trim())
            };
        }
        catch (error) {
            logger_1.logger.error('Failed to cleanup cache:', error);
            return {
                cleaned: false,
                spaceSaved: '0',
                filesDeleted: 0
            };
        }
    }
    /**
     * Remount a drive
     */
    async remountDrive(mountPoint) {
        try {
            logger_1.logger.info(`Remounting drive at ${mountPoint}`);
            // First unmount
            await execAsync(`fusermount -u "${mountPoint}"`).catch(async () => {
                await execAsync(`sudo umount "${mountPoint}"`);
            });
            // Wait a moment
            await new Promise(resolve => setTimeout(resolve, 2000));
            // Find the original mount command from logs or config
            // This would need to be implemented based on your specific setup
            logger_1.logger.info(`Drive unmounted, needs manual remount for now`);
            return true;
        }
        catch (error) {
            logger_1.logger.error('Failed to remount drive:', error);
            return false;
        }
    }
    /**
     * Get rclone version
     */
    async getRcloneVersion() {
        try {
            const { stdout } = await execAsync('rclone version');
            const match = stdout.match(/rclone v([\\d.]+)/);
            return match ? match[1] : 'Unknown';
        }
        catch (error) {
            return 'Not installed';
        }
    }
    /**
     * Format bytes per second to readable speed
     */
    formatSpeed(bytesPerSec) {
        if (bytesPerSec === 0)
            return '0 B/s';
        const units = ['B/s', 'KB/s', 'MB/s', 'GB/s'];
        const index = Math.floor(Math.log(bytesPerSec) / Math.log(1024));
        return `${(bytesPerSec / Math.pow(1024, index)).toFixed(2)} ${units[index]}`;
    }
    /**
     * Check if cleanup is needed based on disk space
     */
    async isCleanupNeeded(thresholdPercent = 80) {
        try {
            const disks = await this.getSystemDiskSpace();
            const rootDisk = disks.find(d => d.mountedOn === '/');
            if (rootDisk && rootDisk.usePercent > thresholdPercent) {
                logger_1.logger.warn(`Disk space usage at ${rootDisk.usePercent}%, cleanup recommended`);
                return true;
            }
            return false;
        }
        catch (error) {
            logger_1.logger.error('Failed to check cleanup need:', error);
            return false;
        }
    }
}
exports.RcloneMonitorService = RcloneMonitorService;
exports.default = RcloneMonitorService;
//# sourceMappingURL=rclone-monitor.js.map
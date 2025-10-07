"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.FileTransferService = void 0;
const events_1 = require("events");
const fs_1 = __importDefault(require("fs"));
const child_process_1 = require("child_process");
const util_1 = require("util");
const path = __importStar(require("path"));
const logger_1 = require("../utils/logger");
const uuid_1 = require("uuid");
class TransferAbortError extends Error {
    reason;
    constructor(reason) {
        super(`Transfer ${reason}`);
        this.reason = reason;
        this.name = 'TransferAbortError';
    }
}
const execAsync = (0, util_1.promisify)(child_process_1.exec);
class FileTransferService extends events_1.EventEmitter {
    transfers = new Map();
    maxConcurrentTransfers = 4; // Google Drive best practice
    activeTransfers = 0;
    transferQueue = [];
    mounts = new Map();
    mountPrefix = 'file-explorer-'; // Unique prefix for File Explorer mounts
    db;
    // Allow more time for initial I/O handshakes on SMB/Azure before calling a stall
    stallThresholdMs = 180000; // 3 minutes without progress
    stallCheckIntervalMs = 15000; // 15 second checks
    zombieGracePeriodMs = 10000; // give streams 10s to attach before considering dead
    constructor(db) {
        super();
        this.db = db;
        this.initializeService();
    }
    async initializeService() {
        await this.refreshMounts();
        // Start queue processor
        setInterval(() => this.processQueue(), 2000);
        this.startStallMonitor();
        logger_1.logger.info('File Transfer Service initialized');
    }
    startStallMonitor() {
        setInterval(() => this.detectStalledTransfers(), this.stallCheckIntervalMs);
    }
    detectStalledTransfers() {
        const now = Date.now();
        for (const job of this.transfers.values()) {
            if (job.status !== 'running') {
                continue;
            }
            const lastActivity = job.lastProgressAt ?? (job.startTime ? job.startTime.getTime() : now);
            if (now - lastActivity < this.stallThresholdMs) {
                continue;
            }
            const secondsStalled = Math.round((now - lastActivity) / 1000);
            const reason = `No transfer progress detected for ${secondsStalled} seconds.`;
            logger_1.logger.warn(`[${job.id}] Transfer stalled after ${secondsStalled}s without progress. Marking as stalled.`);
            job.stalledReason = reason;
            const hadStreams = Boolean(job.activeReadStream || job.activeWriteStream);
            if (job.activeReadStream) {
                job.activeReadStream.destroy(new TransferAbortError('stalled'));
            }
            if (job.activeWriteStream) {
                job.activeWriteStream.destroy(new TransferAbortError('stalled'));
            }
            if (!hadStreams && job.status === 'running') {
                this.finalizeStalledJob(job, reason);
            }
        }
    }
    /**
     * Refresh only File Explorer mounts (with prefix)
     */
    /**
     * Mount a Google Drive
     */
    async mountGoogleDrive(name, remoteName, mountPath) {
        try {
            // Use prefixed mount path for File Explorer
            const actualMountPath = mountPath.startsWith('/mnt/')
                ? `/mnt/${this.mountPrefix}${name}`
                : mountPath;
            // Create mount directory
            await execAsync(`mkdir -p ${actualMountPath}`);
            // Create a prefixed remote name for File Explorer
            const prefixedRemote = `${this.mountPrefix}${remoteName}`;
            // Check if the original remote exists and copy it
            try {
                await execAsync(`rclone config show ${remoteName}`);
                await execAsync(`rclone config copy ${remoteName} ${prefixedRemote}`);
            }
            catch {
                // Remote doesn't exist, user needs to configure it first
                logger_1.logger.error(`Remote ${remoteName} not found. Please configure it first using rclone config.`);
                return false;
            }
            // Mount using rclone with Google Drive optimized settings
            const mountCmd = `rclone mount ${prefixedRemote}: ${actualMountPath} \
        --vfs-cache-mode writes \
        --vfs-cache-max-size 10G \
        --vfs-cache-max-age 72h \
        --vfs-read-chunk-size 32M \
        --vfs-read-chunk-size-limit 2G \
        --buffer-size 32M \
        --drive-chunk-size 32M \
        --drive-upload-cutoff 32M \
        --drive-acknowledge-abuse \
        --transfers 4 \
        --checkers 8 \
        --tpslimit 10 \
        --tpslimit-burst 10 \
        --daemon`;
            await execAsync(mountCmd);
            const mount = {
                name,
                type: 'gdrive',
                mountPath: actualMountPath,
                remoteName: prefixedRemote,
                isActive: true
            };
            this.mounts.set(name, mount);
            await this.updateMountStats(name);
            logger_1.logger.info(`Mounted Google Drive: ${name} at ${actualMountPath}`);
            return true;
        }
        catch (error) {
            logger_1.logger.error(`Failed to mount Google Drive: ${error}`);
            return false;
        }
    }
    /**
     * Mount an S3-compatible storage
     */
    async mountS3Storage(name, endpoint, accessKey, secretKey, bucket, mountPath) {
        try {
            // Configure rclone for S3 with File Explorer prefix
            const remoteName = `${this.mountPrefix}s3-${name.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
            await execAsync(`rclone config create ${remoteName} s3 \
        provider=Other \
        endpoint=${endpoint} \
        access_key_id=${accessKey} \
        secret_access_key=${secretKey} \
        no_check_bucket=true`);
            // Use prefixed mount path for File Explorer
            const actualMountPath = mountPath.startsWith('/mnt/')
                ? `/mnt/${this.mountPrefix}${name}`
                : mountPath;
            // Create mount directory
            await execAsync(`mkdir -p ${actualMountPath}`);
            // Mount with S3-optimized settings
            const mountCmd = `rclone mount ${remoteName}:${bucket} ${actualMountPath} \
        --vfs-cache-mode writes \
        --vfs-cache-max-size 10G \
        --vfs-cache-max-age 24h \
        --vfs-read-chunk-size 128M \
        --buffer-size 128M \
        --transfers 8 \
        --checkers 16 \
        --daemon`;
            await execAsync(mountCmd);
            const mount = {
                name,
                type: 's3',
                mountPath: actualMountPath,
                remoteName,
                isActive: true
            };
            this.mounts.set(name, mount);
            await this.updateMountStats(name);
            logger_1.logger.info(`Mounted S3 storage: ${name} at ${actualMountPath}`);
            return true;
        }
        catch (error) {
            logger_1.logger.error(`Failed to mount S3 storage: ${error}`);
            return false;
        }
    }
    /**
     * Unmount a drive
     */
    async unmountDrive(remoteName) {
        let mountToRemove;
        for (const [, mount] of this.mounts) {
            if (mount.remoteName === remoteName) {
                mountToRemove = mount;
                break;
            }
        }
        if (!mountToRemove) {
            logger_1.logger.warn(`Mount with remote name ${remoteName} not found`);
            return false;
        }
        const mountPath = mountToRemove.mountPath;
        const errors = [];
        const swallowIfNotMounted = (err) => {
            const stderr = (err?.stderr || err?.message || '').toString().toLowerCase();
            return stderr.includes('not mounted') || stderr.includes('no such file') || stderr.includes('not found');
        };
        try {
            if (mountToRemove.type === 'smb') {
                try {
                    await execAsync(`umount "${mountPath}"`);
                    logger_1.logger.info(`Unmounted SMB mount ${mountPath}`);
                }
                catch (error) {
                    if (!swallowIfNotMounted(error)) {
                        logger_1.logger.warn(`Regular umount failed for ${mountPath}, attempting force`, error);
                        try {
                            await execAsync(`umount -f "${mountPath}"`);
                            logger_1.logger.info(`Force unmounted SMB mount ${mountPath}`);
                        }
                        catch (forceError) {
                            if (!swallowIfNotMounted(forceError)) {
                                errors.push(`Failed to unmount SMB path ${mountPath}: ${forceError?.stderr || forceError?.message}`);
                            }
                        }
                    }
                }
            }
            else {
                try {
                    await execAsync(`fusermount -u "${mountPath}"`);
                    logger_1.logger.info(`Unmounted FUSE mount ${mountPath}`);
                }
                catch (error) {
                    if (!swallowIfNotMounted(error)) {
                        logger_1.logger.warn(`fusermount -u failed for ${mountPath}, attempting fusermount -uz`, error);
                        try {
                            await execAsync(`fusermount -uz "${mountPath}"`);
                            logger_1.logger.info(`Force unmounted FUSE mount ${mountPath}`);
                        }
                        catch (forceError) {
                            if (!swallowIfNotMounted(forceError)) {
                                errors.push(`Failed to unmount FUSE path ${mountPath}: ${forceError?.stderr || forceError?.message}`);
                            }
                        }
                    }
                }
                try {
                    await execAsync(`rclone config delete "${remoteName}"`, { timeout: 5000 });
                    logger_1.logger.info(`Removed rclone remote ${remoteName}`);
                }
                catch (deleteError) {
                    const stderr = deleteError?.stderr || deleteError?.message || '';
                    if (!/not found|doesn't exist|isn't configured/i.test(stderr)) {
                        errors.push(`Failed to delete rclone remote ${remoteName}: ${stderr}`);
                    }
                }
            }
            try {
                await execAsync(`rmdir "${mountPath}" 2>/dev/null || true`);
            }
            catch (removeError) {
                logger_1.logger.warn(`Unable to remove mount directory ${mountPath}`, removeError);
            }
            for (const [name, mount] of this.mounts) {
                if (mount.remoteName === remoteName || mount.mountPath === mountPath) {
                    this.mounts.delete(name);
                }
            }
            await this.refreshMounts();
            if (errors.length > 0) {
                errors.forEach(err => logger_1.logger.warn(err));
            }
            else {
                logger_1.logger.info(`Successfully unmounted drive ${remoteName}`);
            }
            return errors.length === 0;
        }
        catch (error) {
            logger_1.logger.error(`Failed to unmount drive ${remoteName}`, error);
            return false;
        }
    }
    /**
     * List files in a directory
     */
    async listFiles(mountPath, subPath = '') {
        try {
            const fullPath = path.join(mountPath, subPath);
            // Use rclone lsjson for better performance with remote mounts
            const { stdout } = await execAsync(`rclone lsjson "${fullPath}" --max-depth 1 2>/dev/null || echo "[]"`);
            const items = JSON.parse(stdout || '[]');
            return items.map((item) => ({
                name: item.Name,
                path: path.join(subPath, item.Name),
                type: item.IsDir ? 'folder' : 'file',
                size: item.Size || 0,
                modTime: item.ModTime,
                mimeType: item.MimeType
            }));
        }
        catch (error) {
            logger_1.logger.error(`Failed to list files: ${error}`);
            return [];
        }
    }
    /**
     * Create a transfer job
     */
    async createTransfer(sourcePath, destinationPath, sourceMount, destinationMount, operation = 'copy') {
        const jobId = (0, uuid_1.v4)();
        const job = {
            id: jobId,
            sourcePath,
            destinationPath,
            sourceMount,
            destinationMount,
            type: 'folder',
            status: 'pending',
            progress: 0,
            bytesTransferred: 0,
            totalBytes: 0,
            totalFiles: 0,
            filesTransferred: 0,
            speed: '0 B/s',
            eta: 'calculating...',
            operation,
            lastProgressAt: Date.now(),
            resumeRequested: false,
            attemptCount: 0,
            plan: [],
            currentTaskIndex: 0,
            completedBytes: 0,
            planBytes: 0,
            skippedFiles: 0
        };
        // Determine if the source path is a file or folder
        try {
            const sourceStat = await fs_1.default.promises.stat(sourcePath);
            job.type = sourceStat.isDirectory() ? 'folder' : 'file';
        }
        catch (error) {
            job.status = 'failed';
            job.error = `Source path not found: ${sourcePath}`;
            this.transfers.set(jobId, job);
            this.emit('transfer:complete', job);
            return jobId;
        }
        this.transfers.set(jobId, job);
        job.planReady = false;
        this.transferQueue.push(jobId);
        this.emit('transfer:created', job);
        logger_1.logger.info(`Created ${operation} transfer job ${jobId}: ${sourcePath} -> ${destinationPath}`);
        return jobId;
    }
    /**
     * Process the transfer queue
     */
    async processQueue() {
        if (this.activeTransfers >= this.maxConcurrentTransfers) {
            return;
        }
        const nextJobId = this.transferQueue.shift();
        if (!nextJobId) {
            return;
        }
        const job = this.transfers.get(nextJobId);
        if (!job || job.status !== 'pending') {
            return;
        }
        this.startTransfer(nextJobId).catch(error => {
            logger_1.logger.error(`Failed to start transfer ${nextJobId}`, error);
        });
    }
    /**
     * Start a transfer
     */
    async startTransfer(jobId) {
        const job = this.transfers.get(jobId);
        if (!job)
            return;
        job.attemptCount = (job.attemptCount ?? 0) + 1;
        job.stalledAt = undefined;
        job.stalledReason = undefined;
        job.error = undefined;
        if (!job.planReady) {
            await this.buildTransferPlan(job);
            job.planReady = true;
            logger_1.logger.info(`[${jobId}] Transfer plan built with ${job.plan.length} file(s), ${this.formatBytes(job.planBytes)} total.`);
        }
        if (job.plan.length === 0) {
            job.status = 'completed';
            job.progress = 100;
            job.speed = '0 B/s';
            job.eta = '-';
            job.endTime = new Date();
            this.emit('transfer:complete', job);
            logger_1.logger.info(`Transfer job ${jobId} skipped (no files to ${job.operation}).`);
            return;
        }
        job.lastProgressAt = Date.now();
        job.startTime = job.startTime ?? new Date();
        job.speedSampleBytes = job.bytesTransferred;
        job.speedSampleTimestamp = Date.now();
        job.status = 'running';
        job.speed = '0 B/s';
        job.eta = 'calculating...';
        job.zombieNotified = false;
        this.activeTransfers++;
        this.emit('transfer:started', job);
        logger_1.logger.info(`[${jobId}] Transfer status set to running`);
        await this.runNextTask(jobId);
    }
    async buildTransferPlan(job) {
        const plan = [];
        let totalBytes = 0;
        let skippedFiles = 0;
        const queue = [];
        const enqueueFile = async (relativePath, absoluteSource, absoluteDestination) => {
            try {
                const sourceStat = await fs_1.default.promises.stat(absoluteSource);
                if (!sourceStat.isFile()) {
                    return;
                }
                const destinationStat = await fs_1.default.promises.stat(absoluteDestination).catch(() => null);
                if (destinationStat && destinationStat.isFile() && destinationStat.size >= sourceStat.size) {
                    if (job.operation === 'move') {
                        logger_1.logger.info(`[${job.id}] Scheduling cleanup for ${relativePath} – destination already has file of equal/larger size (${destinationStat.size} >= ${sourceStat.size}).`);
                        plan.push({
                            source: absoluteSource,
                            destination: absoluteDestination,
                            relativePath,
                            size: sourceStat.size,
                            skipCopy: true
                        });
                        skippedFiles += 1;
                        totalBytes += sourceStat.size;
                    }
                    else {
                        logger_1.logger.info(`[${job.id}] Skipping ${relativePath} – destination file exists (${destinationStat.size} >= ${sourceStat.size}).`);
                        skippedFiles += 1;
                    }
                    return;
                }
                plan.push({
                    source: absoluteSource,
                    destination: absoluteDestination,
                    relativePath,
                    size: sourceStat.size
                });
                totalBytes += sourceStat.size;
            }
            catch (error) {
                logger_1.logger.warn(`[${job.id}] Unable to queue file ${absoluteSource}`, error);
            }
        };
        if (job.type === 'file') {
            const relativePath = path.basename(job.sourcePath);
            const destinationFile = job.destinationPath;
            await enqueueFile(relativePath, job.sourcePath, destinationFile);
        }
        else {
            queue.push('');
            const visited = new Set();
            while (queue.length > 0) {
                const relativePath = queue.pop();
                const sourceDir = relativePath ? path.join(job.sourcePath, relativePath) : job.sourcePath;
                let dirents;
                try {
                    dirents = await fs_1.default.promises.readdir(sourceDir, { withFileTypes: true });
                }
                catch (error) {
                    logger_1.logger.warn(`[${job.id}] Failed to read directory ${sourceDir}`, error);
                    continue;
                }
                for (const entry of dirents) {
                    const childRelative = relativePath ? path.join(relativePath, entry.name) : entry.name;
                    const sourceItem = path.join(job.sourcePath, childRelative);
                    const destItem = path.join(job.destinationPath, childRelative);
                    if (entry.isDirectory()) {
                        if (!visited.has(childRelative)) {
                            visited.add(childRelative);
                            queue.push(childRelative);
                        }
                    }
                    else if (entry.isFile()) {
                        await enqueueFile(childRelative, sourceItem, destItem);
                    }
                }
            }
        }
        plan.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
        job.plan = plan;
        job.planBytes = totalBytes;
        job.totalBytes = totalBytes;
        job.totalFiles = plan.length;
        job.skippedFiles = skippedFiles;
        job.bytesTransferred = 0;
        job.completedBytes = 0;
        job.currentTaskIndex = 0;
        logger_1.logger.info(`[${job.id}] Transfer plan ready: ${plan.length} file(s) to process, ${skippedFiles} skipped, ${this.formatBytes(totalBytes)} total.`);
    }
    async runNextTask(jobId) {
        const job = this.transfers.get(jobId);
        if (!job) {
            return;
        }
        while (true) {
            if (job.cancelRequested) {
                this.finalizeCancelledJob(job);
                return;
            }
            if (job.pauseRequested) {
                this.finalizePausedJob(job);
                return;
            }
            if (job.currentTaskIndex >= job.plan.length) {
                job.status = 'completed';
                job.progress = 100;
                job.speed = '0 B/s';
                job.eta = '-';
                job.endTime = new Date();
                this.activeTransfers = Math.max(0, this.activeTransfers - 1);
                this.emit('transfer:complete', job);
                if (job.skippedFiles > 0) {
                    logger_1.logger.warn(`[${job.id}] Transfer completed with ${job.skippedFiles} skipped file(s). Verify destination to ensure parity.`);
                }
                if (job.operation === 'move') {
                    await this.auditSourceCleanup(job).catch(error => {
                        logger_1.logger.warn(`[${job.id}] Failed to audit source directory after move`, error);
                    });
                }
                this.processQueue();
                return;
            }
            const task = job.plan[job.currentTaskIndex];
            job.currentFile = task.relativePath;
            try {
                await this.transferSingleFile(job, task);
                job.currentTaskIndex += 1;
                job.currentFile = undefined;
            }
            catch (error) {
                if (error instanceof TransferAbortError) {
                    if (error.reason === 'cancelled') {
                        this.finalizeCancelledJob(job);
                    }
                    else if (error.reason === 'paused') {
                        this.finalizePausedJob(job);
                    }
                    else {
                        this.finalizeStalledJob(job, error.message);
                    }
                }
                else {
                    job.status = 'failed';
                    job.error = error instanceof Error ? error.message : String(error);
                    job.endTime = new Date();
                    this.activeTransfers = Math.max(0, this.activeTransfers - 1);
                    this.emit('transfer:complete', job);
                    this.processQueue();
                }
                return;
            }
        }
    }
    async transferSingleFile(job, task) {
        const destinationDir = path.dirname(task.destination);
        await fs_1.default.promises.mkdir(destinationDir, { recursive: true });
        if (task.skipCopy) {
            logger_1.logger.info(`[${job.id}] Destination already satisfied for ${task.relativePath}; performing source cleanup only.`);
            job.completedBytes += task.size;
            job.filesTransferred += 1;
            job.bytesTransferred = job.completedBytes;
            job.speedSampleTimestamp = Date.now();
            job.speedSampleBytes = job.completedBytes;
            job.speed = '0 B/s';
            job.eta = '-';
            this.updateJobProgress(job);
            if (job.operation === 'move') {
                try {
                    await fs_1.default.promises.unlink(task.source);
                    await this.removeEmptyParents(path.dirname(task.source), job.sourcePath);
                    logger_1.logger.info(`[${job.id}] Removed source copy for ${task.relativePath} during cleanup.`);
                }
                catch (error) {
                    logger_1.logger.warn(`[${job.id}] Failed to cleanup source file ${task.source} during cleanup`, error);
                }
            }
            return;
        }
        const existingDestination = await fs_1.default.promises.stat(task.destination).catch(() => null);
        if (existingDestination && existingDestination.isFile()) {
            if (existingDestination.size >= task.size) {
                job.skippedFiles += 1;
                job.filesTransferred += 1;
                job.completedBytes += task.size;
                job.bytesTransferred = job.completedBytes;
                this.updateJobProgress(job);
                logger_1.logger.info(`[${job.id}] Skipped ${task.relativePath} during execution – destination already satisfied.`);
                return;
            }
            try {
                await fs_1.default.promises.unlink(task.destination);
            }
            catch (error) {
                logger_1.logger.warn(`[${job.id}] Failed to remove partial destination ${task.destination}`, error);
            }
        }
        const sourceStat = await fs_1.default.promises.stat(task.source);
        const totalSize = sourceStat.size;
        task.size = totalSize;
        await new Promise((resolve, reject) => {
            const readStream = fs_1.default.createReadStream(task.source);
            const writeStream = fs_1.default.createWriteStream(task.destination, { flags: 'w' });
            job.activeReadStream = readStream;
            job.activeWriteStream = writeStream;
            let taskBytes = 0;
            const cleanup = () => {
                job.activeReadStream = null;
                job.activeWriteStream = null;
                readStream.removeAllListeners();
                writeStream.removeAllListeners();
            };
            const onChunk = (chunk) => {
                const chunkSize = typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length;
                taskBytes += chunkSize;
                job.bytesTransferred = job.completedBytes + taskBytes;
                this.updateJobProgress(job);
            };
            const onError = (error) => {
                cleanup();
                if (error instanceof TransferAbortError) {
                    reject(error);
                }
                else if (job.cancelRequested) {
                    reject(new TransferAbortError('cancelled'));
                }
                else if (job.pauseRequested) {
                    reject(new TransferAbortError('paused'));
                }
                else {
                    reject(error);
                }
            };
            const onClose = () => {
                cleanup();
                (async () => {
                    job.completedBytes += taskBytes;
                    job.filesTransferred += 1;
                    job.bytesTransferred = job.completedBytes;
                    this.updateJobProgress(job);
                    if (job.operation === 'move') {
                        try {
                            await fs_1.default.promises.unlink(task.source);
                            await this.removeEmptyParents(path.dirname(task.source), job.sourcePath);
                        }
                        catch (error) {
                            logger_1.logger.warn(`[${job.id}] Failed to cleanup source file ${task.source}`, error);
                        }
                    }
                    resolve();
                })().catch(reject);
            };
            readStream.on('data', onChunk);
            readStream.on('error', onError);
            writeStream.on('error', onError);
            writeStream.on('close', onClose);
            if (job.cancelRequested) {
                onError(new TransferAbortError('cancelled'));
                return;
            }
            if (job.pauseRequested) {
                onError(new TransferAbortError('paused'));
                return;
            }
            readStream.pipe(writeStream);
        });
    }
    updateJobProgress(job) {
        const now = Date.now();
        job.lastProgressAt = now;
        if (!job.speedSampleTimestamp) {
            job.speedSampleTimestamp = now;
            job.speedSampleBytes = job.bytesTransferred;
        }
        const elapsed = now - (job.speedSampleTimestamp ?? now);
        if (elapsed >= 1000 && job.speedSampleTimestamp !== undefined && job.speedSampleBytes !== undefined) {
            const bytesDelta = job.bytesTransferred - job.speedSampleBytes;
            const seconds = elapsed / 1000;
            job.speed = this.formatSpeed(bytesDelta / seconds);
            job.speedSampleTimestamp = now;
            job.speedSampleBytes = job.bytesTransferred;
            const remainingBytes = Math.max(job.planBytes - job.bytesTransferred, 0);
            if (bytesDelta > 0) {
                const estimatedSeconds = remainingBytes / (bytesDelta / seconds);
                job.eta = remainingBytes > 0 ? this.formatEta(Math.round(estimatedSeconds)) : '-';
            }
        }
        if (job.planBytes > 0) {
            job.progress = Math.min(100, (job.bytesTransferred / job.planBytes) * 100);
        }
        else {
            job.progress = 100;
        }
        this.emit('transfer:progress', job);
    }
    async auditSourceCleanup(job) {
        try {
            const remainingFiles = [];
            const stack = [];
            try {
                const initialStat = await fs_1.default.promises.stat(job.sourcePath);
                if (!initialStat.isDirectory()) {
                    logger_1.logger.warn(`[${job.id}] Source path ${job.sourcePath} is not a directory during cleanup audit.`);
                    return;
                }
                stack.push(job.sourcePath);
            }
            catch (error) {
                if (error && error.code === 'ENOENT') {
                    logger_1.logger.info(`[${job.id}] Source path ${job.sourcePath} no longer exists after move – cleanup successful.`);
                    return;
                }
                throw error;
            }
            let fileCount = 0;
            const sampleLimit = 5;
            while (stack.length > 0) {
                const currentPath = stack.pop();
                let dirents;
                try {
                    dirents = await fs_1.default.promises.readdir(currentPath, { withFileTypes: true });
                }
                catch (error) {
                    logger_1.logger.warn(`[${job.id}] Failed to inspect ${currentPath} during cleanup audit`, error);
                    continue;
                }
                if (dirents.length === 0 && currentPath !== job.sourcePath) {
                    continue;
                }
                for (const entry of dirents) {
                    const fullPath = path.join(currentPath, entry.name);
                    if (entry.isDirectory()) {
                        stack.push(fullPath);
                    }
                    else if (entry.isFile()) {
                        fileCount += 1;
                        if (remainingFiles.length < sampleLimit) {
                            const relative = path.relative(job.sourcePath, fullPath) || entry.name;
                            remainingFiles.push(relative);
                        }
                    }
                }
            }
            if (fileCount === 0) {
                logger_1.logger.info(`[${job.id}] Source path ${job.sourcePath} is empty after move.`);
                return;
            }
            const sampleText = remainingFiles.length > 0 ? ` Example files: ${remainingFiles.join(', ')}` : '';
            logger_1.logger.warn(`[${job.id}] Source path still contains ${fileCount} file(s) after move.${sampleText}`);
        }
        catch (error) {
            logger_1.logger.warn(`[${job.id}] Unexpected error while auditing source cleanup`, error);
        }
    }
    finalizeCancelledJob(job) {
        job.cancelRequested = false;
        job.status = 'cancelled';
        job.speed = '0 B/s';
        job.eta = '-';
        job.endTime = new Date();
        this.transferQueue = this.transferQueue.filter(id => id !== job.id);
        job.activeReadStream = null;
        job.activeWriteStream = null;
        job.currentFile = undefined;
        this.activeTransfers = Math.max(0, this.activeTransfers - 1);
        this.emit('transfer:cancelled', job);
        this.emit('transfer:complete', job);
        this.processQueue();
    }
    finalizePausedJob(job) {
        job.pauseRequested = false;
        job.status = 'paused';
        job.speed = '0 B/s';
        job.eta = '-';
        this.transferQueue = this.transferQueue.filter(id => id !== job.id);
        job.activeReadStream = null;
        job.activeWriteStream = null;
        job.currentFile = undefined;
        this.activeTransfers = Math.max(0, this.activeTransfers - 1);
        this.emit('transfer:paused', job);
        this.processQueue();
    }
    finalizeStalledJob(job, message) {
        job.stalledAt = new Date();
        job.stalledReason = message;
        job.error = message;
        job.status = 'stalled';
        job.speed = '0 B/s';
        job.eta = 'stalled';
        job.resumeRequested = true;
        this.transferQueue = this.transferQueue.filter(id => id !== job.id);
        job.activeReadStream = null;
        job.activeWriteStream = null;
        job.currentFile = undefined;
        this.activeTransfers = Math.max(0, this.activeTransfers - 1);
        this.emit('transfer:stalled', job);
        this.processQueue();
    }
    formatBytes(bytes) {
        if (!Number.isFinite(bytes)) {
            return '0 B';
        }
        const absolute = Math.abs(bytes);
        if (absolute < 1024) {
            return `${bytes.toFixed(0)} B`;
        }
        const units = ['KB', 'MB', 'GB', 'TB', 'PB'];
        let value = absolute / 1024;
        let unitIndex = 0;
        while (value >= 1024 && unitIndex < units.length - 1) {
            value /= 1024;
            unitIndex += 1;
        }
        const sign = bytes < 0 ? '-' : '';
        return `${sign}${value.toFixed(1)} ${units[unitIndex]}`;
    }
    formatSpeed(bytesPerSecond) {
        if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) {
            return '0 B/s';
        }
        return `${this.formatBytes(bytesPerSecond)}/s`;
    }
    formatEta(totalSeconds) {
        if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
            return '-';
        }
        if (totalSeconds === 0) {
            return '0s';
        }
        const parts = [];
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = Math.floor(totalSeconds % 60);
        if (hours > 0) {
            parts.push(`${hours}h`);
        }
        if (minutes > 0) {
            parts.push(`${minutes}m`);
        }
        if (seconds > 0 || parts.length === 0) {
            parts.push(`${seconds}s`);
        }
        return parts.join(' ');
    }
    async removeEmptyParents(currentPath, root) {
        const normalizedRoot = path.resolve(root);
        let cursor = path.resolve(currentPath);
        while (cursor.startsWith(normalizedRoot) && cursor !== normalizedRoot) {
            try {
                const entries = await fs_1.default.promises.readdir(cursor);
                if (entries.length > 0) {
                    return;
                }
                await fs_1.default.promises.rmdir(cursor);
            }
            catch (error) {
                return;
            }
            cursor = path.dirname(cursor);
        }
    }
    /**
     * Pause a transfer
    */
    async pauseTransfer(jobId) {
        const job = this.transfers.get(jobId);
        if (!job)
            return;
        if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
            return;
        }
        if (job.status === 'paused') {
            return;
        }
        job.pauseRequested = true;
        if (job.activeReadStream) {
            job.activeReadStream.destroy(new TransferAbortError('paused'));
        }
        if (job.activeWriteStream) {
            job.activeWriteStream.destroy(new TransferAbortError('paused'));
        }
        if (job.status === 'pending') {
            job.pauseRequested = false;
            job.status = 'paused';
            this.emit('transfer:paused', job);
        }
    }
    /**
     * Resume a paused transfer
    */
    async resumeTransfer(jobId) {
        const job = this.transfers.get(jobId);
        if (!job)
            return;
        if (job.status === 'paused' || job.status === 'stalled' || job.status === 'failed' || job.status === 'cancelled') {
            job.pauseRequested = false;
            job.cancelRequested = false;
            job.status = 'pending';
            job.error = undefined;
            job.resumeRequested = true;
            job.lastProgressAt = Date.now();
            if (!this.transferQueue.includes(jobId)) {
                this.transferQueue.push(jobId);
            }
            this.processQueue();
            logger_1.logger.info(`Resumed transfer: ${jobId}`);
        }
    }
    /**
     * Cancel a transfer
    */
    async cancelTransfer(jobId) {
        const job = this.transfers.get(jobId);
        if (!job)
            return;
        if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
            return;
        }
        job.cancelRequested = true;
        job.pauseRequested = false;
        if (job.activeReadStream) {
            job.activeReadStream.destroy(new TransferAbortError('cancelled'));
        }
        if (job.activeWriteStream) {
            job.activeWriteStream.destroy(new TransferAbortError('cancelled'));
        }
        if (job.status === 'pending') {
            this.finalizeCancelledJob(job);
        }
    }
    /**
     * Get all transfers
     */
    getTransfers() {
        logger_1.logger.debug(`=== GET TRANSFERS CALLED ===`);
        logger_1.logger.debug(`Total transfers in map: ${this.transfers.size}`);
        logger_1.logger.debug(`Active transfers: ${this.activeTransfers}/${this.maxConcurrentTransfers}`);
        logger_1.logger.debug(`Queue length: ${this.transferQueue.length}`);
        const transfersArray = Array.from(this.transfers.values());
        // Check for zombie transfers (status=running without active streams for a grace period)
        const now = Date.now();
        transfersArray.forEach((transfer) => {
            if (transfer.status !== 'running' || transfer.zombieNotified) {
                return;
            }
            if (transfer.activeReadStream || transfer.activeWriteStream) {
                return;
            }
            const lastActivity = transfer.lastProgressAt
                ?? (transfer.startTime ? transfer.startTime.getTime() : 0);
            if (lastActivity === 0 || now - lastActivity < this.zombieGracePeriodMs) {
                return;
            }
            transfer.zombieNotified = true;
            logger_1.logger.warn(`Detected zombie transfer: ${transfer.id} - marking as failed after ${Math.round((now - lastActivity) / 1000)}s without an active stream`);
            transfer.status = 'failed';
            transfer.error = 'Transfer worker became inactive before streaming began';
            transfer.endTime = new Date();
            transfer.currentFile = undefined;
            this.activeTransfers = Math.max(0, this.activeTransfers - 1);
            this.emit('transfer:complete', transfer);
            this.processQueue();
        });
        logger_1.logger.debug(`Returning ${transfersArray.length} transfers:`);
        transfersArray.forEach((transfer, index) => {
            logger_1.logger.debug(`Transfer ${index + 1}: ${transfer.id}`);
            logger_1.logger.debug(`  Status: ${transfer.status}`);
            logger_1.logger.debug(`  Progress: ${transfer.progress}%`);
            logger_1.logger.debug(`  Speed: ${transfer.speed || 'N/A'}`);
            logger_1.logger.debug(`  ETA: ${transfer.eta || 'N/A'}`);
            logger_1.logger.debug(`  Active stream: ${transfer.activeReadStream || transfer.activeWriteStream ? 'Yes' : 'No'}`);
        });
        return transfersArray;
    }
    /**
     * Get a specific transfer
     */
    getTransfer(jobId) {
        return this.transfers.get(jobId);
    }
    /**
     * Clear completed transfers
     */
    clearCompleted() {
        const removableStatuses = ['completed', 'cancelled', 'failed', 'stalled'];
        const removedIds = [];
        for (const [id, job] of this.transfers) {
            if (removableStatuses.includes(job.status)) {
                this.transfers.delete(id);
                removedIds.push(id);
            }
        }
        if (removedIds.length > 0) {
            this.transferQueue = this.transferQueue.filter(jobId => !removedIds.includes(jobId));
        }
        this.emit('transfers:cleared');
    }
    /**
     * Get all mounts
     */
    getMounts() {
        return Array.from(this.mounts.values());
    }
    /**
     * Refresh mount list - only shows File Explorer mounts
     */
    async refreshMounts() {
        try {
            this.mounts.clear();
            const activeMountKeys = new Set();
            const configuredMounts = await this.loadConfiguredMountDefinitions();
            // Detect active rclone mounts
            try {
                const { stdout: rcloneStdout } = await execAsync('mount | grep "fuse.rclone"');
                const rcloneLines = rcloneStdout.split('\n').filter(line => line.trim());
                for (const line of rcloneLines) {
                    if (!line.includes(`/mnt/${this.mountPrefix}`)) {
                        continue;
                    }
                    const match = line.match(/^([^:]+):([^\s]*)\s+on\s+(\/mnt\/file-explorer-[^\s]+)/);
                    if (!match) {
                        continue;
                    }
                    const [, remoteName, , mountPath] = match;
                    const mountDir = path.basename(mountPath);
                    const configured = configuredMounts.get(mountDir);
                    const displayName = configured?.displayName ?? this.formatDisplayName(remoteName || mountDir);
                    const type = configured?.type ?? this.mapRemoteType(configured?.rawType || '', remoteName);
                    const mount = {
                        name: displayName,
                        type,
                        mountPath,
                        remoteName: configured?.remoteName ?? remoteName ?? mountDir,
                        isActive: true
                    };
                    this.mounts.set(mountDir, mount);
                    activeMountKeys.add(mountDir);
                    await this.updateMountStats(mountDir);
                }
            }
            catch (error) {
                logger_1.logger.debug('No rclone mounts found');
            }
            // Detect active SMB/CIFS mounts created by File Explorer
            try {
                const { stdout: cifsStdout } = await execAsync('mount | grep "type cifs"');
                const cifsLines = cifsStdout.split('\n').filter(line => line.trim());
                for (const line of cifsLines) {
                    if (!line.includes(`/mnt/${this.mountPrefix}smb-`)) {
                        continue;
                    }
                    const match = line.match(/^([^\s]+)\s+on\s+(\/mnt\/file-explorer-smb-[^\s]+)\s+type\s+cifs/);
                    if (!match) {
                        continue;
                    }
                    const [, source, mountPath] = match;
                    const mountDir = path.basename(mountPath);
                    const configured = configuredMounts.get(mountDir);
                    const displayName = configured?.displayName ?? this.formatDisplayName(mountDir);
                    const mount = {
                        name: displayName,
                        type: 'smb',
                        mountPath,
                        remoteName: configured?.remoteName ?? source,
                        isActive: true
                    };
                    this.mounts.set(mountDir, mount);
                    activeMountKeys.add(mountDir);
                    await this.updateMountStats(mountDir);
                    logger_1.logger.debug(`Found SMB mount: ${mountDir} at ${mountPath}`);
                }
            }
            catch (error) {
                logger_1.logger.debug('No SMB/CIFS mounts found');
            }
            // Merge configured mounts so they appear even when inactive
            for (const [mountDir, definition] of configuredMounts.entries()) {
                const existing = this.mounts.get(mountDir);
                if (existing) {
                    existing.name = definition.displayName;
                    existing.type = definition.type ?? existing.type;
                    existing.remoteName = definition.remoteName ?? existing.remoteName;
                    existing.mountPath = definition.mountPath ?? existing.mountPath;
                    existing.isActive = activeMountKeys.has(mountDir);
                    continue;
                }
                this.mounts.set(mountDir, {
                    name: definition.displayName,
                    type: definition.type ?? 'gdrive',
                    mountPath: definition.mountPath ?? `/mnt/${mountDir}`,
                    remoteName: definition.remoteName ?? mountDir,
                    isActive: false
                });
            }
            logger_1.logger.info(`Found ${this.mounts.size} File Explorer mounts (active: ${activeMountKeys.size})`);
            this.emit('mounts:updated', this.getMounts());
        }
        catch (error) {
            logger_1.logger.error('Error refreshing mounts:', error);
        }
    }
    async loadConfiguredMountDefinitions() {
        const configured = new Map();
        const dbDefinitions = this.loadConfiguredMountsFromDb();
        for (const [key, value] of dbDefinitions.entries()) {
            configured.set(key, value);
        }
        const rcloneDefinitions = await this.loadConfiguredMountsFromRclone();
        for (const [key, value] of rcloneDefinitions.entries()) {
            if (configured.has(key)) {
                const existing = configured.get(key);
                existing.remoteName = existing.remoteName || value.remoteName;
                existing.mountPath = existing.mountPath || value.mountPath;
                existing.type = existing.type || value.type;
                existing.rawType = existing.rawType || value.rawType;
                existing.displayName = existing.displayName || value.displayName;
            }
            else {
                configured.set(key, value);
            }
        }
        return configured;
    }
    loadConfiguredMountsFromDb() {
        const results = new Map();
        if (!this.db) {
            return results;
        }
        try {
            const rows = this.db.getDB().prepare(`
        SELECT name, type, remote_name, mount_path
        FROM file_explorer_mounts
      `).all();
            for (const row of rows) {
                const remoteName = row.remote_name || (row.mount_path ? path.basename(row.mount_path) : '');
                const mountPath = row.mount_path || `/mnt/${remoteName}`;
                const key = path.basename(mountPath);
                if (!key) {
                    continue;
                }
                results.set(key, {
                    displayName: row.name || this.formatDisplayName(remoteName || key),
                    remoteName: remoteName || key,
                    mountPath,
                    type: this.mapMountType(row.type, remoteName),
                    rawType: row.type
                });
            }
        }
        catch (error) {
            logger_1.logger.warn('Failed to load File Explorer mounts from database', error);
        }
        return results;
    }
    async loadConfiguredMountsFromRclone() {
        const results = new Map();
        try {
            const { stdout } = await execAsync('rclone config show');
            const lines = stdout.split('\n');
            let currentRemote = null;
            let currentType = null;
            const flushRemote = () => {
                if (!currentRemote || !currentRemote.startsWith(this.mountPrefix)) {
                    return;
                }
                const mountPath = `/mnt/${currentRemote}`;
                const key = path.basename(mountPath);
                const displayName = this.formatDisplayName(currentRemote);
                const type = this.mapRemoteType(currentType ?? '', currentRemote);
                results.set(key, {
                    displayName,
                    remoteName: currentRemote,
                    mountPath,
                    type,
                    rawType: currentType ?? undefined
                });
            };
            for (const rawLine of lines) {
                const line = rawLine.trim();
                if (!line) {
                    continue;
                }
                const sectionMatch = line.match(/^\[([^\]]+)\]$/);
                if (sectionMatch) {
                    flushRemote();
                    currentRemote = sectionMatch[1];
                    currentType = null;
                    continue;
                }
                if (currentRemote && line.startsWith('type')) {
                    const [, value] = line.split('=');
                    currentType = value?.trim() || null;
                }
            }
            flushRemote();
        }
        catch (error) {
            logger_1.logger.debug('Unable to read rclone configuration', error);
        }
        return results;
    }
    formatDisplayName(raw) {
        const withoutPrefix = raw.replace(this.mountPrefix, '');
        return withoutPrefix
            .split(/[-_]/)
            .filter(Boolean)
            .map(segment => segment.charAt(0).toUpperCase() + segment.slice(1))
            .join(' ') || raw;
    }
    mapMountType(rawType, remoteName) {
        const value = (rawType || remoteName || '').toLowerCase();
        if (value.includes('azure'))
            return 'azure';
        if (value.includes('s3') || value.includes('wasabi') || value.includes('backblaze') || value.includes('b2'))
            return 's3';
        if (value.includes('smb') || value.includes('cifs') || value.includes('network'))
            return 'smb';
        return 'gdrive';
    }
    mapRemoteType(rawType, remoteName) {
        const value = (rawType || remoteName || '').toLowerCase();
        if (value.includes('azure'))
            return 'azure';
        if (value.includes('s3') || value.includes('wasabi') || value.includes('backblaze') || value.includes('b2'))
            return 's3';
        if (value.includes('smb') || value.includes('cifs'))
            return 'smb';
        if (value.includes('drive') || value.includes('gdrive'))
            return 'gdrive';
        return 'gdrive';
    }
    /**
     * Update mount statistics
     */
    async updateMountStats(name) {
        const mount = this.mounts.get(name);
        if (!mount)
            return;
        try {
            const { stdout } = await execAsync(`df -B1 "${mount.mountPath}" | tail -1`);
            const parts = stdout.trim().split(/\s+/);
            if (parts.length >= 4) {
                mount.totalSpace = parseInt(parts[1]);
                mount.usedSpace = parseInt(parts[2]);
                mount.freeSpace = parseInt(parts[3]);
            }
        }
        catch (error) {
            // Stats not available
        }
    }
    /**
     * Unmount a drive
     */
    async unmount(name) {
        let mount = this.mounts.get(name);
        if (!mount) {
            mount = Array.from(this.mounts.values()).find(m => m.name === name || path.basename(m.mountPath) === name);
        }
        if (!mount)
            return false;
        try {
            await execAsync(`fusermount -u ${mount.mountPath}`);
            this.mounts.delete(path.basename(mount.mountPath));
            this.emit('mount:removed', mount.name);
            logger_1.logger.info(`Unmounted: ${mount.name}`);
            return true;
        }
        catch (error) {
            logger_1.logger.error(`Failed to unmount ${name}: ${error}`);
            return false;
        }
    }
}
exports.FileTransferService = FileTransferService;
//# sourceMappingURL=file-transfer-service.js.map
"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DownloadManager = void 0;
const events_1 = require("events");
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const axios_1 = __importDefault(require("axios"));
const emby_client_1 = require("./emby-client");
const drive_manager_1 = require("./drive-manager");
const logger_1 = require("../utils/logger");
const promises_1 = require("stream/promises");
const fs_2 = require("fs");
class DownloadManager extends events_1.EventEmitter {
    db;
    emby1;
    driveManager;
    activeDownloads = new Map();
    maxConcurrentDownloads = 4;
    baseMountPath = '/mnt/emby-realitytv';
    isProcessing = false;
    downloadStats = new Map();
    abortReasons = new Map();
    healthCheckIntervalMs = 60_000;
    stallTimeoutMs = 5 * 60_000;
    metricsSnapshotIntervalMs = 120_000;
    lastMetricsLog = 0;
    constructor(db, emby1Url, emby1ApiKey) {
        super();
        this.db = db;
        this.emby1 = new emby_client_1.EmbyClient(emby1Url, emby1ApiKey);
        this.driveManager = new drive_manager_1.DriveManager(db);
        this.initializeDatabase();
        this.loadActiveDownloads();
        this.startProcessingLoop();
        this.startHealthMonitor();
    }
    initializeDatabase() {
        try {
            this.db.getDB().exec(`
        CREATE TABLE IF NOT EXISTS download_jobs (
          id TEXT PRIMARY KEY,
          item_id TEXT NOT NULL,
          item_name TEXT NOT NULL,
          series_name TEXT,
          series_id TEXT,
          season_number INTEGER,
          episode_number INTEGER,
          source_url TEXT NOT NULL,
          target_path TEXT NOT NULL,
          target_drive TEXT,
          file_size INTEGER,
          downloaded_bytes INTEGER DEFAULT 0,
          status TEXT DEFAULT 'pending',
          progress REAL DEFAULT 0,
          speed REAL,
          retry_count INTEGER DEFAULT 0,
          max_retries INTEGER DEFAULT 3,
          error_message TEXT,
          started_at TEXT,
          completed_at TEXT,
          created_at TEXT DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        

        CREATE TABLE IF NOT EXISTS download_error_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          job_id TEXT,
          timestamp TEXT DEFAULT CURRENT_TIMESTAMP,
          error_type TEXT,
          error_code TEXT,
          error_message TEXT,
          stack_trace TEXT,
          item_name TEXT,
          series_name TEXT,
          season_number INTEGER,
          episode_number INTEGER,
          retry_count INTEGER,
          context TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_error_log_job_id ON download_error_log(job_id);
        CREATE INDEX IF NOT EXISTS idx_error_log_timestamp ON download_error_log(timestamp);
        CREATE INDEX IF NOT EXISTS idx_error_log_type ON download_error_log(error_type);

        CREATE TABLE IF NOT EXISTS download_stats (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          timestamp TEXT DEFAULT CURRENT_TIMESTAMP,
          total_jobs INTEGER,
          completed_jobs INTEGER,
          failed_jobs INTEGER,
          pending_jobs INTEGER,
          active_jobs INTEGER,
          total_bytes_downloaded INTEGER,
          average_speed REAL,
          success_rate REAL
        );

        CREATE INDEX IF NOT EXISTS idx_download_jobs_status ON download_jobs(status);
        CREATE INDEX IF NOT EXISTS idx_download_jobs_item_id ON download_jobs(item_id);
      `);
            // Ensure new metadata columns exist
            try {
                const columns = this.db.getDB().prepare('PRAGMA table_info(download_jobs)').all();
                const ensureColumn = (name, alterSql, description) => {
                    const exists = columns.some(col => col.name === name);
                    if (!exists) {
                        this.db.getDB().exec(alterSql);
                        logger_1.logger.info(description);
                    }
                };
                ensureColumn('target_drive', 'ALTER TABLE download_jobs ADD COLUMN target_drive TEXT', 'Added target_drive column to download_jobs table');
                ensureColumn('target_drive_name', 'ALTER TABLE download_jobs ADD COLUMN target_drive_name TEXT', 'Added target_drive_name column to download_jobs table');
                ensureColumn('library_id', 'ALTER TABLE download_jobs ADD COLUMN library_id TEXT', 'Added library_id column to download_jobs table');
                ensureColumn('library_name', 'ALTER TABLE download_jobs ADD COLUMN library_name TEXT', 'Added library_name column to download_jobs table');
                ensureColumn('library_type', 'ALTER TABLE download_jobs ADD COLUMN library_type TEXT', 'Added library_type column to download_jobs table');
                ensureColumn('series_id', 'ALTER TABLE download_jobs ADD COLUMN series_id TEXT', 'Added series_id column to download_jobs table');
            }
            catch (err) {
                logger_1.logger.debug('Download jobs metadata columns already present', err);
            }
            logger_1.logger.info('Download manager database tables initialized');
        }
        catch (error) {
            logger_1.logger.error('Failed to initialize download database:', error);
        }
    }
    loadActiveDownloads() {
        try {
            logger_1.logger.info('Loading active downloads from database...');
            // Get all downloading jobs from database
            const activeJobs = this.db.getDB().prepare(`
        SELECT 
          id,
          item_id as itemId,
          item_name as itemName,
          series_name as seriesName,
          series_id as seriesId,
          season_number as seasonNumber,
          episode_number as episodeNumber,
          source_url as sourceUrl,
          target_path as targetPath,
          target_drive as targetDrive,
          target_drive_name as targetDriveName,
          library_id as libraryId,
          library_name as libraryName,
          library_type as libraryType,
          file_size as fileSize,
          downloaded_bytes as downloadedBytes,
          status,
          progress,
          speed,
          retry_count as retryCount,
          max_retries as maxRetries,
          error_message as error,
          created_at as createdAt,
          completed_at as completedAt,
          updated_at as updatedAt
        FROM download_jobs
        WHERE status = 'downloading'
        ORDER BY created_at ASC
      `).all();
            logger_1.logger.info(`Found ${activeJobs.length} active downloads in database`);
            // Add them to the activeDownloads Map so they show up in getActiveDownloads()
            activeJobs.forEach(job => {
                logger_1.logger.info(`Loading active download: ${job.itemName} (${job.progress}%)`);
                // Create dummy abort controller since we can't resume the actual HTTP request
                const abortController = new AbortController();
                this.activeDownloads.set(job.id, {
                    job,
                    abortController,
                    lastProgressAt: Date.now(),
                    lastBytes: job.downloadedBytes || 0
                });
                // Reset status to pending so they get picked up by the processing loop
                this.updateJobStatus(job.id, 'pending');
            });
            logger_1.logger.info(`Loaded ${this.activeDownloads.size} active downloads into memory`);
        }
        catch (error) {
            logger_1.logger.error('Failed to load active downloads:', error);
        }
    }
    startProcessingLoop() {
        logger_1.logger.info('Starting download processing loop (5 second intervals)');
        setInterval(() => {
            logger_1.logger.debug('Download processing loop tick');
            if (!this.isProcessing) {
                logger_1.logger.debug('Not currently processing, calling processQueue()');
                this.processQueue();
            }
            else {
                logger_1.logger.debug('Already processing, skipping this tick');
            }
        }, 5000); // Check every 5 seconds
    }
    startHealthMonitor() {
        logger_1.logger.info('Starting download health monitor (60 second intervals)');
        setInterval(() => {
            try {
                this.monitorActiveDownloads();
            }
            catch (error) {
                logger_1.logger.error('Download health monitor encountered an error:', error);
            }
        }, this.healthCheckIntervalMs);
    }
    monitorActiveDownloads() {
        const now = Date.now();
        this.activeDownloads.forEach((activeDownload, jobId) => {
            if (this.abortReasons.has(jobId)) {
                return; // Skip entries already marked for abort handling
            }
            const timeSinceProgress = now - activeDownload.lastProgressAt;
            if (timeSinceProgress >= this.stallTimeoutMs) {
                const hasMadeProgress = (activeDownload.job.downloadedBytes || 0) > 0;
                this.handlePotentialStall(jobId, activeDownload, timeSinceProgress, hasMadeProgress);
            }
        });
        if (now - this.lastMetricsLog >= this.metricsSnapshotIntervalMs) {
            this.lastMetricsLog = now;
            this.logQueueMetrics();
        }
    }
    handlePotentialStall(jobId, activeDownload, stallDurationMs, hasMadeProgress) {
        const stallSeconds = Math.round(stallDurationMs / 1000);
        logger_1.logger.warn('[DownloadHealth] Detected stalled download', {
            jobId,
            itemName: activeDownload.job.itemName,
            progress: parseFloat((activeDownload.job.progress || 0).toFixed(2)),
            downloadedBytes: activeDownload.job.downloadedBytes,
            stallSeconds,
            hasMadeProgress
        });
        this.abortReasons.set(jobId, 'stalled');
        try {
            activeDownload.abortController.abort();
        }
        catch (abortError) {
            logger_1.logger.error(`[DownloadHealth] Failed to abort stalled download ${activeDownload.job.itemName}`, abortError);
        }
    }
    logQueueMetrics() {
        try {
            const stats = this.getDownloadStats();
            const oldestPending = this.db.getDB().prepare(`
        SELECT item_name as itemName, created_at as createdAt
        FROM download_jobs
        WHERE status = 'pending'
        ORDER BY created_at ASC
        LIMIT 1
      `).get();
            const oldestPendingAgeSeconds = oldestPending
                ? Math.round((Date.now() - new Date(oldestPending.createdAt).getTime()) / 1000)
                : 0;
            const activeSummaries = Array.from(this.activeDownloads.values()).map(active => ({
                jobId: active.job.id,
                itemName: active.job.itemName,
                progress: parseFloat((active.job.progress || 0).toFixed(2)),
                secondsSinceProgress: Math.round((Date.now() - active.lastProgressAt) / 1000)
            }));
            logger_1.logger.info('[DownloadHealth] Queue snapshot', {
                totalJobs: stats.totalJobs,
                active: stats.activeJobs,
                pending: stats.pendingJobs,
                failed: stats.failedJobs,
                completed: stats.completedJobs,
                oldestPending: oldestPending ? oldestPending.itemName : null,
                oldestPendingAgeSeconds,
                activeSummaries
            });
            if (stats.pendingJobs > 0 && stats.activeJobs === 0) {
                logger_1.logger.warn('[DownloadHealth] Pending downloads detected with no active workers; triggering queue processing');
                setImmediate(() => this.processQueue());
            }
        }
        catch (error) {
            logger_1.logger.error('[DownloadHealth] Failed to capture queue snapshot', error);
        }
    }
    async processQueue() {
        logger_1.logger.debug(`=== PROCESSING DOWNLOAD QUEUE ===`);
        logger_1.logger.debug(`Active downloads: ${this.activeDownloads.size}/${this.maxConcurrentDownloads}`);
        logger_1.logger.debug(`Is processing: ${this.isProcessing}`);
        if (this.activeDownloads.size >= this.maxConcurrentDownloads) {
            logger_1.logger.debug(`Max concurrent downloads reached, skipping queue processing`);
            return;
        }
        this.isProcessing = true;
        logger_1.logger.debug(`Set isProcessing to true`);
        try {
            // Get pending jobs from database
            logger_1.logger.debug(`Querying database for pending jobs...`);
            const pendingJobs = this.db.getDB().prepare(`
        SELECT 
          id,
          item_id as itemId,
          item_name as itemName,
          series_name as seriesName,
          series_id as seriesId,
          season_number as seasonNumber,
          episode_number as episodeNumber,
          source_url as sourceUrl,
          target_path as targetPath,
          target_drive as targetDrive,
          target_drive_name as targetDriveName,
          library_id as libraryId,
          library_name as libraryName,
          library_type as libraryType,
          file_size as fileSize,
          downloaded_bytes as downloadedBytes,
          status,
          progress,
          speed,
          retry_count as retryCount,
          max_retries as maxRetries,
          error_message as errorMessage,
          started_at as startedAt,
          completed_at as completedAt,
          created_at as createdAt,
          updated_at as updatedAt
        FROM download_jobs 
        WHERE status = 'pending' 
        ORDER BY created_at ASC 
        LIMIT ?
      `).all(this.maxConcurrentDownloads - this.activeDownloads.size);
            logger_1.logger.debug(`Found ${pendingJobs.length} pending jobs to process`);
            if (pendingJobs.length === 0) {
                logger_1.logger.debug(`No pending jobs found, queue processing complete`);
                return;
            }
            pendingJobs.forEach((job, index) => {
                logger_1.logger.debug(`Pending job ${index + 1}:`);
                logger_1.logger.debug(`  ID: ${job.id}`);
                logger_1.logger.debug(`  Item: ${job.itemName}`);
                logger_1.logger.debug(`  Progress: ${job.progress}%`);
                logger_1.logger.debug(`  Status: ${job.status}`);
                logger_1.logger.debug(`  Retry count: ${job.retryCount}/${job.maxRetries}`);
            });
            // Start downloads concurrently (without awaiting)
            const downloadPromises = [];
            for (const job of pendingJobs) {
                if (this.activeDownloads.size >= this.maxConcurrentDownloads) {
                    logger_1.logger.debug(`Reached max concurrent downloads while processing queue`);
                    break;
                }
                logger_1.logger.debug(`Starting download for: ${job.itemName}`);
                // Don't await - let them run concurrently
                downloadPromises.push(this.startDownload(job));
            }
            logger_1.logger.debug(`Initiated ${downloadPromises.length} download jobs`);
            // Don't wait for downloads to complete - they'll run in background
        }
        catch (error) {
            logger_1.logger.error('Error processing download queue:', error);
        }
        finally {
            this.isProcessing = false;
            logger_1.logger.debug(`Set isProcessing to false`);
        }
    }
    async addDownloadJob(itemId, itemName, seriesName, seasonNumber, episodeNumber, mediaSource, targetDrive, libraryId, libraryName, libraryType, seriesId) {
        try {
            logger_1.logger.info('=== ADD DOWNLOAD JOB ===');
            logger_1.logger.info(`Item: ${itemName} (ID: ${itemId})`);
            logger_1.logger.info(`Series: ${seriesName || 'N/A'}, Season: ${seasonNumber || 'N/A'}, Episode: ${episodeNumber || 'N/A'}`);
            logger_1.logger.info(`Target drive: ${targetDrive || 'default'}`);
            logger_1.logger.info(`Library context: ${libraryName || 'Unknown'} (${libraryId || 'N/A'})`);
            logger_1.logger.info(`Series context: ${seriesName || 'N/A'} (${seriesId || 'N/A'})`);
            logger_1.logger.info(`MediaSource provided: ${mediaSource ? 'Yes' : 'No'}`);
            // Get stream URL - use provided mediaSource or fetch it
            let streamUrl = null;
            if (mediaSource && mediaSource.Id) {
                // Use provided media source
                streamUrl = this.emby1.getDirectStreamUrl(itemId, mediaSource.Id);
                logger_1.logger.info(`Generated stream URL from media source: ${streamUrl}`);
            }
            else {
                logger_1.logger.info(`No media source provided, attempting to fetch stream URL for ${itemId}`);
                // Try to fetch item details (may fail with CDN)
                streamUrl = await this.getStreamUrl(itemId);
                logger_1.logger.info(`Stream URL fetch result: ${streamUrl ? 'SUCCESS' : 'FAILED'}`);
                // If all else fails, try a direct stream URL (works for most items)
                if (!streamUrl) {
                    logger_1.logger.info(`Attempting fallback direct stream URL for ${itemId}`);
                    // Generate a direct stream URL without MediaSource ID
                    streamUrl = this.emby1.getDirectStreamUrl(itemId, `mediasource_${itemId}`);
                    logger_1.logger.info(`Fallback stream URL generated: ${streamUrl}`);
                }
            }
            if (!streamUrl) {
                logger_1.logger.error(`Failed to get stream URL for ${itemName} (${itemId})`);
                throw new Error('Unable to get stream URL for item');
            }
            // Determine target drive
            let selectedDrive = targetDrive;
            if (!selectedDrive && seriesName) {
                // Auto-detect drive based on existing show directory or available space
                selectedDrive = await this.driveManager.getDriveForShow(seriesName);
            }
            if (!selectedDrive) {
                selectedDrive = this.baseMountPath; // Default fallback
            }
            const targetDriveName = await this.resolveDriveLabel(selectedDrive);
            const normalizedLibraryId = libraryId?.trim() || undefined;
            const normalizedLibraryName = libraryName?.trim() || undefined;
            const normalizedLibraryType = libraryType?.trim() || undefined;
            if (targetDriveName) {
                logger_1.logger.info(`Resolved drive label: ${targetDriveName}`);
            }
            if (normalizedLibraryName || normalizedLibraryId) {
                logger_1.logger.info(`Resolved library association: ${normalizedLibraryName || 'Unknown'} (${normalizedLibraryId || 'N/A'})`);
            }
            // Create folder structure on the selected drive
            const targetPath = this.createTargetPath(itemName, seriesName, seasonNumber, episodeNumber, selectedDrive);
            // Create download job
            const jobId = `download_${Date.now()}_${itemId}`;
            const job = {
                id: jobId,
                itemId,
                itemName,
                seriesName,
                seriesId,
                seasonNumber,
                episodeNumber,
                sourceUrl: streamUrl,
                targetPath,
                targetDrive: selectedDrive,
                targetDriveName,
                libraryId: normalizedLibraryId,
                libraryName: normalizedLibraryName,
                libraryType: normalizedLibraryType,
                downloadedBytes: 0,
                status: 'pending',
                progress: 0,
                retryCount: 0,
                maxRetries: 3,
                createdAt: new Date()
            };
            // Save to database
            this.db.getDB().prepare(`
        INSERT INTO download_jobs (
          id, item_id, item_name, series_name, series_id, season_number, episode_number,
          source_url, target_path, target_drive, target_drive_name,
          library_id, library_name, library_type,
          downloaded_bytes, status, progress,
          retry_count, max_retries, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(job.id, job.itemId, job.itemName, job.seriesName, job.seriesId || null, job.seasonNumber, job.episodeNumber, job.sourceUrl, job.targetPath, job.targetDrive || null, job.targetDriveName || null, job.libraryId || null, job.libraryName || null, job.libraryType || null, job.downloadedBytes, job.status, job.progress, job.retryCount, job.maxRetries, job.createdAt?.toISOString());
            logger_1.logger.info(`Added download job ${jobId} for ${itemName}`);
            this.emit('jobAdded', job);
            // Kick the queue so the new job starts without waiting for the next poll
            setImmediate(() => this.processQueue());
            return jobId;
        }
        catch (error) {
            logger_1.logger.error(`Failed to add download job for ${itemName}:`, error);
            throw error;
        }
    }
    createTargetPath(itemName, seriesName, seasonNumber, episodeNumber, basePath) {
        let targetPath = basePath || this.baseMountPath;
        if (seriesName) {
            // TV Show structure: /SeriesName/Season X/Episode.mp4
            const sanitizedSeriesName = this.sanitizeFilename(seriesName);
            targetPath = path_1.default.join(targetPath, sanitizedSeriesName);
            if (seasonNumber !== undefined) {
                targetPath = path_1.default.join(targetPath, `Season ${seasonNumber}`);
            }
            if (episodeNumber !== undefined) {
                const episodeFilename = `${sanitizedSeriesName} - S${String(seasonNumber).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')} - ${this.sanitizeFilename(itemName)}.mp4`;
                targetPath = path_1.default.join(targetPath, episodeFilename);
            }
            else {
                targetPath = path_1.default.join(targetPath, `${this.sanitizeFilename(itemName)}.mp4`);
            }
        }
        else {
            // Movie or standalone content
            targetPath = path_1.default.join(targetPath, `${this.sanitizeFilename(itemName)}.mp4`);
        }
        return targetPath;
    }
    async resolveDriveLabel(drivePath) {
        if (!drivePath) {
            return undefined;
        }
        try {
            const info = await this.driveManager.getDriveInfo(drivePath);
            if (info?.name) {
                return info.name;
            }
        }
        catch (error) {
            logger_1.logger.debug(`Unable to resolve drive label for ${drivePath}`, error);
        }
        return path_1.default.basename(drivePath) || drivePath;
    }
    sanitizeFilename(filename) {
        return filename
            .replace(/[<>:"/\\|?*]/g, '') // Remove invalid characters
            .replace(/\s+/g, ' ') // Normalize spaces
            .trim();
    }
    async getStreamUrl(itemId) {
        try {
            logger_1.logger.info(`Attempting to get stream URL for item ${itemId}`);
            const item = await this.emby1.getItem(itemId);
            logger_1.logger.info(`Got item details: ${item ? 'Success' : 'Failed'}`);
            if (item.MediaSources && item.MediaSources.length > 0) {
                const mediaSource = item.MediaSources[0];
                logger_1.logger.info(`Found ${item.MediaSources.length} media sources, using first one: ${mediaSource.Id}`);
                const streamUrl = this.emby1.getDirectStreamUrl(itemId, mediaSource.Id);
                logger_1.logger.info(`Generated stream URL: ${streamUrl}`);
                return streamUrl;
            }
            logger_1.logger.warn(`No media sources found for item ${itemId}`);
            return null;
        }
        catch (error) {
            logger_1.logger.error(`Failed to get stream URL for item ${itemId}: ${error.message}`);
            logger_1.logger.error(`Error details: ${JSON.stringify(error.response?.data || error)}`);
            return null;
        }
    }
    async startDownload(job) {
        try {
            logger_1.logger.info(`Starting download for ${job.itemName}`);
            // Update status to downloading
            this.updateJobStatus(job.id, 'downloading');
            // Mark as active immediately
            const abortController = new AbortController();
            this.activeDownloads.set(job.id, {
                job,
                abortController,
                lastProgressAt: Date.now(),
                lastBytes: job.downloadedBytes || 0
            });
            if (!this.downloadStats.has(job.id)) {
                const now = Date.now();
                this.downloadStats.set(job.id, {
                    startTime: now,
                    lastBytes: job.downloadedBytes || 0,
                    lastProgressAt: now
                });
            }
            // Check if file exists and might be corrupt
            const fileExists = fs_1.default.existsSync(job.targetPath);
            if (fileExists) {
                // Check for corruption indicators
                const stats = fs_1.default.statSync(job.targetPath);
                // Consider file corrupt if:
                // 1. Size is 0
                // 2. Size is suspiciously small (< 1MB for video files)
                // 3. Size doesn't match expected if we know it
                if (stats.size === 0 || stats.size < 1048576) {
                    logger_1.logger.info(`Existing file ${job.targetPath} appears corrupt (size: ${stats.size}), will overwrite`);
                    // Delete corrupt file before re-download
                    fs_1.default.unlinkSync(job.targetPath);
                }
                else if (job.fileSize && Math.abs(stats.size - job.fileSize) > 1024) {
                    logger_1.logger.info(`Existing file ${job.targetPath} size mismatch (expected: ${job.fileSize}, actual: ${stats.size}), will overwrite`);
                    // Delete mismatched file before re-download
                    fs_1.default.unlinkSync(job.targetPath);
                }
                else {
                    logger_1.logger.info(`File already exists and appears valid: ${job.targetPath}`);
                    this.updateJobStatus(job.id, 'completed', undefined, 'File already exists');
                    this.activeDownloads.delete(job.id);
                    return;
                }
            }
            // Create directory if it doesn't exist
            const targetDir = path_1.default.dirname(job.targetPath);
            if (!fs_1.default.existsSync(targetDir)) {
                fs_1.default.mkdirSync(targetDir, { recursive: true });
            }
            // Start download with progress tracking (don't await here)
            this.performDownload(job, abortController);
        }
        catch (error) {
            logger_1.logger.error(`Failed to start download for ${job.itemName}:`, error);
            this.logDownloadError(job, error);
            this.activeDownloads.delete(job.id);
        }
    }
    async performDownload(job, abortController) {
        try {
            // Start download with progress tracking
            const response = await (0, axios_1.default)({
                method: 'GET',
                url: job.sourceUrl,
                responseType: 'stream',
                signal: abortController.signal,
                headers: {
                    'User-Agent': 'EmbyConnect/1.0'
                },
                onDownloadProgress: (progressEvent) => {
                    this.updateProgress(job.id, progressEvent);
                }
            });
            const totalSize = parseInt(response.headers['content-length'] || '0');
            if (totalSize > 0) {
                this.updateJobFileSize(job.id, totalSize);
            }
            // Create write stream with temporary file
            const tempPath = `${job.targetPath}.downloading`;
            const writeStream = (0, fs_2.createWriteStream)(tempPath);
            // Track download progress
            let downloadedBytes = 0;
            let lastUpdate = Date.now();
            response.data.on('data', (chunk) => {
                downloadedBytes += chunk.length;
                const now = Date.now();
                if (now - lastUpdate > 1000) { // Update every second
                    const progress = totalSize > 0 ? (downloadedBytes / totalSize) * 100 : 0;
                    const speed = this.calculateSpeed(job.id, downloadedBytes);
                    this.updateJobProgress(job.id, progress, downloadedBytes, speed);
                    this.emit('progress', {
                        jobId: job.id,
                        progress,
                        downloadedBytes,
                        totalSize,
                        speed
                    });
                    lastUpdate = now;
                }
            });
            // Handle download completion
            await (0, promises_1.pipeline)(response.data, writeStream);
            // Rename temp file to final name
            fs_1.default.renameSync(tempPath, job.targetPath);
            // Get actual file size and update progress to 100%
            const fileStats = fs_1.default.statSync(job.targetPath);
            const actualFileSize = fileStats.size;
            this.updateJobProgress(job.id, 100, actualFileSize, 0);
            // Update job as completed
            this.updateJobStatus(job.id, 'completed', new Date());
            this.activeDownloads.delete(job.id);
            this.downloadStats.delete(job.id);
            this.abortReasons.delete(job.id);
            logger_1.logger.info(`Download completed: ${job.itemName} -> ${job.targetPath}`);
            this.emit('completed', { jobId: job.id, targetPath: job.targetPath });
        }
        catch (error) {
            const activeDownload = this.activeDownloads.get(job.id);
            const abortReason = this.abortReasons.get(job.id);
            this.abortReasons.delete(job.id);
            const lastProgressAt = activeDownload?.lastProgressAt || Date.now();
            const stallDurationMs = Date.now() - lastProgressAt;
            if (abortReason === 'stalled') {
                const stallSeconds = Math.round(stallDurationMs / 1000);
                logger_1.logger.warn('[DownloadHealth] Download aborted due to stall', {
                    jobId: job.id,
                    itemName: job.itemName,
                    progress: parseFloat((job.progress || 0).toFixed(2)),
                    downloadedBytes: job.downloadedBytes,
                    stallSeconds
                });
                const stallError = new Error(`Download stalled for ${stallSeconds} seconds without progress`);
                stallError.code = 'DOWNLOAD_STALLED';
                this.logDownloadError(job, stallError);
                const latestJob = this.getJob(job.id);
                const retryCount = latestJob?.retryCount ?? job.retryCount ?? 0;
                const maxRetries = latestJob?.maxRetries ?? job.maxRetries ?? 3;
                if (retryCount < maxRetries) {
                    this.incrementRetryCount(job.id);
                    this.updateJobStatus(job.id, 'pending', undefined, 'Requeued after stall detection');
                    logger_1.logger.info(`[DownloadHealth] Re-queued stalled job ${job.itemName} (retry ${retryCount + 1}/${maxRetries})`);
                    setImmediate(() => this.processQueue());
                }
                else {
                    this.updateJobStatus(job.id, 'failed', undefined, 'Download stalled - max retries reached');
                    logger_1.logger.error(`[DownloadHealth] Marked job ${job.itemName} as failed after repeated stalls`);
                    this.emit('failed', { jobId: job.id, error: 'Download stalled - max retries reached' });
                }
            }
            else if (abortReason === 'cancelled') {
                logger_1.logger.info(`Download cancelled for ${job.itemName}`);
                // cancelDownload already updated status and cleaned partial file
            }
            else {
                logger_1.logger.error(`Download failed for ${job.itemName}:`, error);
                this.logDownloadError(job, error);
                const latestJob = this.getJob(job.id);
                const retryCount = latestJob?.retryCount ?? job.retryCount ?? 0;
                const maxRetries = latestJob?.maxRetries ?? job.maxRetries ?? 3;
                if (retryCount < maxRetries) {
                    logger_1.logger.info(`Retrying download for ${job.itemName} (${retryCount + 1}/${maxRetries})`);
                    this.incrementRetryCount(job.id);
                    this.updateJobStatus(job.id, 'pending');
                }
                else {
                    this.updateJobStatus(job.id, 'failed', undefined, error.message);
                    this.emit('failed', { jobId: job.id, error: error.message });
                }
            }
            this.activeDownloads.delete(job.id);
            this.downloadStats.delete(job.id);
            const tempPath = `${job.targetPath}.downloading`;
            if (fs_1.default.existsSync(tempPath)) {
                fs_1.default.unlinkSync(tempPath);
            }
        }
    }
    calculateSpeed(jobId, currentBytes) {
        const now = Date.now();
        const stats = this.downloadStats.get(jobId) || {
            startTime: now,
            lastBytes: 0,
            lastProgressAt: now
        };
        const timeDiff = (now - stats.startTime) / 1000; // seconds
        const speed = timeDiff > 0 ? currentBytes / timeDiff : 0; // bytes per second
        this.downloadStats.set(jobId, {
            startTime: stats.startTime,
            lastBytes: currentBytes,
            lastProgressAt: now
        });
        return speed;
    }
    calculateETA(downloadedBytes, totalBytes, speedBytesPerSec) {
        if (!speedBytesPerSec || speedBytesPerSec <= 0 || !totalBytes || downloadedBytes >= totalBytes) {
            return null;
        }
        const remainingBytes = totalBytes - downloadedBytes;
        const remainingSeconds = Math.round(remainingBytes / speedBytesPerSec);
        if (remainingSeconds < 60) {
            return `${remainingSeconds}s`;
        }
        else if (remainingSeconds < 3600) {
            const minutes = Math.floor(remainingSeconds / 60);
            const seconds = remainingSeconds % 60;
            return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
        }
        else {
            const hours = Math.floor(remainingSeconds / 3600);
            const minutes = Math.floor((remainingSeconds % 3600) / 60);
            return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
        }
    }
    updateJobStatus(jobId, status, completedAt, error) {
        const stmt = this.db.getDB().prepare(`
      UPDATE download_jobs 
      SET status = ?, completed_at = ?, error_message = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `);
        stmt.run(status, completedAt?.toISOString() || null, error || null, jobId);
    }
    updateJobProgress(jobId, progress, downloadedBytes, speed) {
        logger_1.logger.debug(`=== UPDATING DOWNLOAD PROGRESS ===`);
        logger_1.logger.debug(`Job ID: ${jobId}`);
        logger_1.logger.debug(`Progress: ${progress.toFixed(2)}%`);
        logger_1.logger.debug(`Downloaded bytes: ${downloadedBytes}`);
        logger_1.logger.debug(`Speed: ${speed} bytes/sec (${(speed / 1024 / 1024).toFixed(2)} MB/s)`);
        const stmt = this.db.getDB().prepare(`
      UPDATE download_jobs 
      SET progress = ?, downloaded_bytes = ?, speed = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `);
        const result = stmt.run(progress, downloadedBytes, speed, jobId);
        logger_1.logger.debug(`Database update result: ${result.changes} rows affected`);
        // Also update the in-memory job if it exists
        const activeDownload = this.activeDownloads.get(jobId);
        if (activeDownload) {
            activeDownload.job.progress = progress;
            activeDownload.job.downloadedBytes = downloadedBytes;
            activeDownload.job.speed = speed; // Keep as number (bytes/sec)
            activeDownload.lastProgressAt = Date.now();
            activeDownload.lastBytes = downloadedBytes;
            logger_1.logger.debug(`Updated in-memory job for ${jobId}`);
            logger_1.logger.debug(`  New progress: ${activeDownload.job.progress}%`);
            logger_1.logger.debug(`  New downloaded bytes: ${activeDownload.job.downloadedBytes}`);
            logger_1.logger.debug(`  New speed: ${activeDownload.job.speed} bytes/sec`);
        }
        else {
            logger_1.logger.debug(`No in-memory job found for ${jobId}`);
        }
    }
    updateJobFileSize(jobId, fileSize) {
        const stmt = this.db.getDB().prepare(`
      UPDATE download_jobs 
      SET file_size = ?
      WHERE id = ?
    `);
        stmt.run(fileSize, jobId);
    }
    incrementRetryCount(jobId) {
        const stmt = this.db.getDB().prepare(`
      UPDATE download_jobs 
      SET retry_count = retry_count + 1
      WHERE id = ?
    `);
        stmt.run(jobId);
    }
    updateProgress(jobId, progressEvent) {
        // This method is called by axios progress events
        logger_1.logger.debug(`=== AXIOS PROGRESS UPDATE ===`);
        logger_1.logger.debug(`Job ID: ${jobId}`);
        logger_1.logger.debug(`Progress event:`, {
            loaded: progressEvent.loaded,
            total: progressEvent.total,
            lengthComputable: progressEvent.lengthComputable
        });
        if (progressEvent.total) {
            const progress = (progressEvent.loaded / progressEvent.total) * 100;
            logger_1.logger.debug(`Calculated progress: ${progress.toFixed(2)}%`);
            logger_1.logger.debug(`Emitting progress event for ${jobId}`);
            this.emit('progress', {
                jobId,
                progress,
                loaded: progressEvent.loaded,
                total: progressEvent.total
            });
            logger_1.logger.debug(`Progress event emitted successfully`);
        }
        else {
            logger_1.logger.debug(`No total size available in progress event for ${jobId}`);
        }
    }
    async cancelDownload(jobId) {
        const activeDownload = this.activeDownloads.get(jobId);
        if (activeDownload) {
            this.abortReasons.set(jobId, 'cancelled');
            activeDownload.abortController.abort();
            this.activeDownloads.delete(jobId);
            this.downloadStats.delete(jobId);
        }
        this.updateJobStatus(jobId, 'cancelled');
        // Clean up partial file
        const job = this.db.getDB().prepare('SELECT target_path FROM download_jobs WHERE id = ?').get(jobId);
        if (job) {
            const tempPath = `${job.target_path}.downloading`;
            if (fs_1.default.existsSync(tempPath)) {
                fs_1.default.unlinkSync(tempPath);
            }
        }
    }
    getActiveDownloads() {
        logger_1.logger.debug('=== GETTING ACTIVE DOWNLOADS (DOWNLOAD MANAGER) ===');
        logger_1.logger.debug(`Active downloads map size: ${this.activeDownloads.size}`);
        const activeJobs = Array.from(this.activeDownloads.values()).map(d => d.job);
        logger_1.logger.debug(`Returning ${activeJobs.length} active downloads:`);
        activeJobs.forEach((job, index) => {
            logger_1.logger.debug(`Download ${index + 1}:`);
            logger_1.logger.debug(`  ID: ${job.id}`);
            logger_1.logger.debug(`  Item: ${job.itemName}`);
            logger_1.logger.debug(`  Status: ${job.status}`);
            logger_1.logger.debug(`  Progress: ${job.progress}%`);
            logger_1.logger.debug(`  Speed: ${job.speed || 'N/A'}`);
            logger_1.logger.debug(`  File size: ${job.fileSize || 'N/A'}`);
            logger_1.logger.debug(`  Downloaded bytes: ${job.downloadedBytes}`);
        });
        // Transform to frontend format (snake_case)
        const toISOString = (value) => {
            if (!value) {
                return null;
            }
            if (value instanceof Date) {
                return value.toISOString();
            }
            const parsed = new Date(value);
            return isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
        };
        const transformedJobs = activeJobs.map(job => ({
            id: job.id,
            item_id: job.itemId,
            item_name: job.itemName,
            series_name: job.seriesName,
            series_id: job.seriesId,
            season_number: job.seasonNumber,
            episode_number: job.episodeNumber,
            source_url: job.sourceUrl,
            target_path: job.targetPath,
            target_directory: path_1.default.dirname(job.targetPath),
            target_drive: job.targetDrive,
            target_drive_name: job.targetDriveName,
            library_id: job.libraryId,
            library_name: job.libraryName,
            library_type: job.libraryType,
            file_size: job.fileSize,
            downloaded_bytes: job.downloadedBytes,
            status: job.status,
            progress: job.progress,
            speed: job.speed || 0, // Keep as bytes per second for frontend formatting
            eta: this.calculateETA(job.downloadedBytes, job.fileSize || 0, job.speed || 0),
            retry_count: job.retryCount,
            max_retries: job.maxRetries,
            error: job.error,
            started_at: toISOString(job.startedAt || null),
            created_at: toISOString(job.createdAt || null),
            completed_at: toISOString(job.completedAt || null),
            updated_at: toISOString(job.updatedAt || null)
        }));
        logger_1.logger.debug(`Transformed jobs for frontend:`, transformedJobs.length > 0 ? transformedJobs[0] : 'none');
        return transformedJobs;
    }
    getDownloadStats() {
        const stats = this.db.getDB().prepare(`
      SELECT 
        COUNT(*) as total_jobs,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed_jobs,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed_jobs,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending_jobs,
        SUM(CASE WHEN status = 'downloading' THEN 1 ELSE 0 END) as active_jobs,
        SUM(downloaded_bytes) as total_bytes_downloaded
      FROM download_jobs
    `).get();
        const successRate = stats.total_jobs > 0
            ? (stats.completed_jobs / stats.total_jobs) * 100
            : 0;
        return {
            totalJobs: stats.total_jobs || 0,
            completedJobs: stats.completed_jobs || 0,
            failedJobs: stats.failed_jobs || 0,
            pendingJobs: stats.pending_jobs || 0,
            activeJobs: stats.active_jobs || 0,
            totalBytesDownloaded: stats.total_bytes_downloaded || 0,
            averageSpeed: 0, // Calculate from active downloads
            successRate
        };
    }
    getJobHistory(limit = 50) {
        return this.getJobHistoryPaginated(limit, 0).items;
    }
    getJobHistoryPaginated(limit, offset) {
        const baseSelect = `
      SELECT 
        id,
        item_id as itemId,
        item_name as itemName,
        series_name as seriesName,
        series_id as seriesId,
        season_number as seasonNumber,
        episode_number as episodeNumber,
        source_url as sourceUrl,
        target_path as targetPath,
        target_drive as targetDrive,
        target_drive_name as targetDriveName,
        library_id as libraryId,
        library_name as libraryName,
        library_type as libraryType,
        file_size as fileSize,
        downloaded_bytes as downloadedBytes,
        status,
        progress,
        speed,
        retry_count as retryCount,
        max_retries as maxRetries,
        error_message as errorMessage,
        started_at as startedAt,
        completed_at as completedAt,
        created_at as createdAt,
        updated_at as updatedAt
      FROM download_jobs
      ORDER BY datetime(COALESCE(updated_at, created_at)) DESC
    `;
        const totalRow = this.db.getDB().prepare('SELECT COUNT(*) as total FROM download_jobs').get();
        let items;
        if (limit > 0) {
            items = this.db.getDB().prepare(`${baseSelect} LIMIT ? OFFSET ?`).all(limit, offset);
        }
        else {
            items = this.db.getDB().prepare(baseSelect).all();
        }
        return {
            items,
            total: totalRow?.total || 0
        };
    }
    getJob(jobId) {
        const job = this.db.getDB().prepare(`
      SELECT 
        id,
        item_id as itemId,
        item_name as itemName,
        series_name as seriesName,
        series_id as seriesId,
        season_number as seasonNumber,
        episode_number as episodeNumber,
        source_url as sourceUrl,
        target_path as targetPath,
        target_drive as targetDrive,
        target_drive_name as targetDriveName,
        library_id as libraryId,
        library_name as libraryName,
        library_type as libraryType,
        file_size as fileSize,
        downloaded_bytes as downloadedBytes,
        status,
        progress,
        speed,
        retry_count as retryCount,
        max_retries as maxRetries,
        error_message as errorMessage,
        started_at as startedAt,
        completed_at as completedAt,
        created_at as createdAt,
        updated_at as updatedAt
      FROM download_jobs 
      WHERE id = ?
    `).get(jobId);
        return job || null;
    }
    async retryFailedJobs() {
        const failedJobs = this.db.getDB().prepare(`
      SELECT 
        id,
        item_id as itemId,
        item_name as itemName,
        series_name as seriesName,
        season_number as seasonNumber,
        episode_number as episodeNumber,
        source_url as sourceUrl,
        target_path as targetPath,
        file_size as fileSize,
        downloaded_bytes as downloadedBytes,
        status,
        progress,
        speed,
        retry_count as retryCount,
        max_retries as maxRetries,
        error_message as errorMessage,
        started_at as startedAt,
        completed_at as completedAt,
        created_at as createdAt,
        updated_at as updatedAt
      FROM download_jobs 
      WHERE status = 'failed' AND retry_count < max_retries
    `).all();
        for (const job of failedJobs) {
            this.updateJobStatus(job.id, 'pending');
            logger_1.logger.info(`Retrying failed job: ${job.itemName}`);
        }
    }
    getCompletedJobsBySeries(seriesId) {
        if (!seriesId) {
            return [];
        }
        const jobs = this.db.getDB().prepare(`
      SELECT 
        id,
        item_id as itemId,
        item_name as itemName,
        series_name as seriesName,
        series_id as seriesId,
        season_number as seasonNumber,
        episode_number as episodeNumber,
        source_url as sourceUrl,
        target_path as targetPath,
        target_drive as targetDrive,
        target_drive_name as targetDriveName,
        library_id as libraryId,
        library_name as libraryName,
        library_type as libraryType,
        file_size as fileSize,
        downloaded_bytes as downloadedBytes,
        status,
        progress,
        speed,
        retry_count as retryCount,
        max_retries as maxRetries,
        error_message as errorMessage,
        started_at as startedAt,
        completed_at as completedAt,
        created_at as createdAt,
        updated_at as updatedAt
      FROM download_jobs
      WHERE series_id = ? AND status = 'completed'
      ORDER BY datetime(COALESCE(updated_at, created_at)) DESC
    `).all(seriesId);
        if (jobs.length === 0) {
            return [];
        }
        return jobs;
    }
    getPreferredDriveForSeries(seriesId) {
        if (!seriesId) {
            return null;
        }
        const row = this.db.getDB().prepare(`
      SELECT target_drive as drivePath,
             target_drive_name as driveName,
             COUNT(*) as usageCount
      FROM download_jobs
      WHERE series_id = ?
        AND status = 'completed'
        AND target_drive IS NOT NULL
      GROUP BY target_drive, target_drive_name
      ORDER BY usageCount DESC
      LIMIT 1
    `).get(seriesId);
        if (row && row.drivePath) {
            return row;
        }
        return null;
    }
    async retrySingleJob(jobId) {
        const job = this.db.getDB().prepare(`
      SELECT 
        id,
        item_name as itemName,
        retry_count as retryCount,
        max_retries as maxRetries,
        status
      FROM download_jobs 
      WHERE id = ?
    `).get(jobId);
        if (job && job.status === 'failed') {
            this.updateJobStatus(jobId, 'pending');
            this.db.getDB().prepare('UPDATE download_jobs SET retry_count = 0, error_message = NULL WHERE id = ?').run(jobId);
            logger_1.logger.info(`Retrying single job: ${job.itemName}`);
        }
    }
    clearCompletedJobs() {
        this.db.getDB().prepare('DELETE FROM download_jobs WHERE status = "completed"').run();
        logger_1.logger.info('Cleared completed download jobs');
    }
    async testNetworkDrive() {
        try {
            const testPath = path_1.default.join(this.baseMountPath, '.test_write');
            fs_1.default.writeFileSync(testPath, 'test');
            fs_1.default.unlinkSync(testPath);
            logger_1.logger.info('Network drive is accessible and writable');
            return true;
        }
        catch (error) {
            logger_1.logger.error('Network drive test failed:', error);
            return false;
        }
    }
    logDownloadError(job, error) {
        try {
            const errorType = this.determineErrorType(error);
            const errorCode = error.code || error.response?.status || 'UNKNOWN';
            const stackTrace = error.stack || '';
            const context = JSON.stringify({
                sourceUrl: job.sourceUrl,
                targetPath: job.targetPath,
                fileSize: job.fileSize,
                downloadedBytes: job.downloadedBytes,
                progress: job.progress,
                axiosError: error.isAxiosError || false,
                response: error.response ? {
                    status: error.response.status,
                    statusText: error.response.statusText,
                    headers: error.response.headers
                } : null
            });
            const stmt = this.db.getDB().prepare(`
        INSERT INTO download_error_log (
          job_id, error_type, error_code, error_message, stack_trace,
          item_name, series_name, season_number, episode_number,
          retry_count, context
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
            stmt.run(job.id, errorType, errorCode, error.message || 'Unknown error', stackTrace, job.itemName, job.seriesName || null, job.seasonNumber || null, job.episodeNumber || null, job.retryCount, context);
            logger_1.logger.error(`Logged download error for ${job.itemName}:`, {
                type: errorType,
                code: errorCode,
                message: error.message,
                retryCount: job.retryCount
            });
        }
        catch (logError) {
            logger_1.logger.error('Failed to log download error:', logError);
        }
    }
    determineErrorType(error) {
        if (error.code === 'DOWNLOAD_STALLED')
            return 'DOWNLOAD_STALLED';
        if (error.code === 'ENOENT')
            return 'FILE_NOT_FOUND';
        if (error.code === 'EACCES')
            return 'PERMISSION_DENIED';
        if (error.code === 'ENOSPC')
            return 'DISK_FULL';
        if (error.code === 'ETIMEDOUT')
            return 'TIMEOUT';
        if (error.code === 'ECONNREFUSED')
            return 'CONNECTION_REFUSED';
        if (error.code === 'ECONNRESET')
            return 'CONNECTION_RESET';
        if (error.isAxiosError) {
            if (error.response) {
                const status = error.response.status;
                if (status === 404)
                    return 'HTTP_NOT_FOUND';
                if (status === 401)
                    return 'HTTP_UNAUTHORIZED';
                if (status === 403)
                    return 'HTTP_FORBIDDEN';
                if (status >= 500)
                    return 'HTTP_SERVER_ERROR';
                if (status >= 400)
                    return 'HTTP_CLIENT_ERROR';
            }
            return 'NETWORK_ERROR';
        }
        return 'UNKNOWN_ERROR';
    }
    getErrorLogs(limit = 100, jobId) {
        let query = `
      SELECT * FROM download_error_log 
      ${jobId ? 'WHERE job_id = ?' : ''}
      ORDER BY timestamp DESC 
      LIMIT ?
    `;
        if (jobId) {
            return this.db.getDB().prepare(query).all(jobId, limit);
        }
        else {
            return this.db.getDB().prepare(query).all(limit);
        }
    }
    getErrorSummary() {
        const summary = this.db.getDB().prepare(`
      SELECT 
        error_type,
        COUNT(*) as count,
        MAX(timestamp) as last_occurrence
      FROM download_error_log
      WHERE timestamp > datetime('now', '-7 days')
      GROUP BY error_type
      ORDER BY count DESC
    `).all();
        const recentErrors = this.db.getDB().prepare(`
      SELECT COUNT(*) as count
      FROM download_error_log
      WHERE timestamp > datetime('now', '-1 hour')
    `).get();
        const failedSeries = this.db.getDB().prepare(`
      SELECT 
        series_name,
        COUNT(DISTINCT episode_number) as failed_episodes
      FROM download_error_log
      WHERE series_name IS NOT NULL
      AND timestamp > datetime('now', '-7 days')
      GROUP BY series_name
      ORDER BY failed_episodes DESC
      LIMIT 10
    `).all();
        return {
            errorTypes: summary,
            recentErrorCount: recentErrors?.count || 0,
            failedSeries
        };
    }
    async verifyDownload(jobId) {
        try {
            const job = this.getJob(jobId);
            if (!job) {
                return { valid: false, reason: 'Job not found' };
            }
            if (job.status !== 'completed') {
                return { valid: false, reason: `Job status is ${job.status}` };
            }
            // Check if file exists
            if (!fs_1.default.existsSync(job.targetPath)) {
                return { valid: false, reason: 'File does not exist' };
            }
            // Check file size
            const stats = fs_1.default.statSync(job.targetPath);
            if (stats.size === 0) {
                return { valid: false, reason: 'File is empty' };
            }
            // If we have expected file size, verify it matches (allow 1% tolerance)
            if (job.fileSize && job.fileSize > 0) {
                const tolerance = job.fileSize * 0.01;
                if (Math.abs(stats.size - job.fileSize) > tolerance) {
                    return {
                        valid: false,
                        reason: `File size mismatch: expected ${job.fileSize}, got ${stats.size}`
                    };
                }
            }
            return { valid: true };
        }
        catch (error) {
            logger_1.logger.error(`Failed to verify download ${jobId}:`, error);
            return { valid: false, reason: error.message };
        }
    }
    async verifyAllDownloads() {
        const completedJobs = this.db.getDB().prepare(`
      SELECT id FROM download_jobs WHERE status = 'completed'
    `).all();
        const results = {
            total: completedJobs.length,
            valid: 0,
            invalid: 0,
            errors: []
        };
        for (const job of completedJobs) {
            const verification = await this.verifyDownload(job.id);
            if (verification.valid) {
                results.valid++;
            }
            else {
                results.invalid++;
                results.errors.push({
                    jobId: job.id,
                    reason: verification.reason
                });
            }
        }
        return results;
    }
    getDriveManager() {
        return this.driveManager;
    }
}
exports.DownloadManager = DownloadManager;
//# sourceMappingURL=download-manager.js.map
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import axios, { isAxiosError, type AxiosProgressEvent } from 'axios';
import { DatabaseService } from './database';
import { EmbyClient } from './emby-client';
import { DriveManager } from './drive-manager';
import { logger } from '../utils/logger';
import { pipeline } from 'stream/promises';
import { createWriteStream } from 'fs';
import { logDbAudit } from '../utils/dbInstrumentation';
import type { EmbyMediaSource } from '../types/emby';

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

interface ActiveDownload {
  job: DownloadJob;
  abortController: AbortController;
  lastProgressAt: number;
  lastBytes: number;
}

interface DownloadMetricsSnapshot {
  startTime: number;
  lastBytes: number;
  lastProgressAt: number;
}

export class DownloadManager extends EventEmitter {
  private db: DatabaseService;
  private emby1: EmbyClient;
  private driveManager: DriveManager;
  private activeDownloads: Map<string, ActiveDownload> = new Map();
  private maxConcurrentDownloads: number = 4;
  private baseMountPath: string = '/mnt/emby-realitytv';
  private isProcessing: boolean = false;
  private downloadStats: Map<string, DownloadMetricsSnapshot> = new Map();
  private abortReasons: Map<string, 'stalled' | 'cancelled'> = new Map();
  private healthCheckIntervalMs = 60_000;
  private stallTimeoutMs = 5 * 60_000;
  private metricsSnapshotIntervalMs = 120_000;
  private lastMetricsLog = 0;

  private mapDownloadJobRow(row: Record<string, unknown>): DownloadJob {
    const getValue = (...keys: string[]): unknown => {
      for (const key of keys) {
        if (key in row) {
          return row[key];
        }
      }
      return undefined;
    };

    const getString = (...keys: string[]): string | undefined => {
      const value = getValue(...keys);
      return typeof value === 'string' ? value : undefined;
    };

    const toNumber = (value: unknown): number | undefined => {
      if (value === null || value === undefined) {
        return undefined;
      }
      const num = typeof value === 'number' ? value : Number(value);
      return Number.isNaN(num) ? undefined : num;
    };

    const toDate = (value: unknown): Date | undefined => {
      if (value === null || value === undefined) {
        return undefined;
      }
      const date = value instanceof Date ? value : new Date(value as string | number);
      return Number.isNaN(date.getTime()) ? undefined : date;
    };

    const id = getString('id');
    const itemName = getString('itemName', 'item_name');
    const itemId = getString('itemId', 'item_id');
    const sourceUrl = getString('sourceUrl', 'source_url');
    const targetPath = getString('targetPath', 'target_path');
    const statusValue = getString('status');

    if (!id || !itemName || !sourceUrl || !targetPath || !statusValue) {
      throw new Error('Download job row is missing required columns');
    }

    return {
      id,
      itemId: itemId ?? id,
      itemName,
      seriesName: getString('seriesName', 'series_name') ?? undefined,
      seriesId: getString('seriesId', 'series_id') ?? undefined,
      seasonNumber: toNumber(getValue('seasonNumber', 'season_number')),
      episodeNumber: toNumber(getValue('episodeNumber', 'episode_number')),
      sourceUrl,
      targetPath,
      targetDrive: getString('targetDrive', 'target_drive') ?? undefined,
      targetDriveName: getString('targetDriveName', 'target_drive_name') ?? undefined,
      libraryId: getString('libraryId', 'library_id') ?? undefined,
      libraryName: getString('libraryName', 'library_name') ?? undefined,
      libraryType: getString('libraryType', 'library_type') ?? undefined,
      fileSize: toNumber(getValue('fileSize', 'file_size')),
      downloadedBytes: toNumber(getValue('downloadedBytes', 'downloaded_bytes')) ?? 0,
      status: statusValue as DownloadJob['status'],
      progress: toNumber(getValue('progress')) ?? 0,
      speed: toNumber(getValue('speed')),
      retryCount: toNumber(getValue('retryCount', 'retry_count')) ?? 0,
      maxRetries: toNumber(getValue('maxRetries', 'max_retries')) ?? 0,
      error: getString('error', 'error_message') ?? undefined,
      startedAt: toDate(getValue('startedAt', 'started_at')),
      completedAt: toDate(getValue('completedAt', 'completed_at')),
      createdAt: toDate(getValue('createdAt', 'created_at')) ?? new Date(),
      updatedAt: toDate(getValue('updatedAt', 'updated_at')),
    };
  }

  constructor(
    db: DatabaseService,
    emby1Url: string,
    emby1ApiKey: string
  ) {
    super();
    this.db = db;
    this.emby1 = new EmbyClient(emby1Url, emby1ApiKey);
    this.driveManager = new DriveManager(db);
    void this.bootstrap();
  }

  private async bootstrap(): Promise<void> {
    try {
      await this.loadActiveDownloads();
    } catch (error: unknown) {
      logger.error('Failed to load active downloads during initialization', error);
    }
    this.startProcessingLoop();
    this.startHealthMonitor();
  }

  private async loadActiveDownloads(): Promise<void> {
    logDbAudit('DownloadManager.loadActiveDownloads', undefined, this.db.getClientType());
    try {
      logger.info('Loading active downloads from database...');

      const activeJobs = await this.db.fetch(
        'DownloadManager.loadActiveDownloads',
        `SELECT 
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
          started_at as startedAt,
          completed_at as completedAt,
          created_at as createdAt,
          updated_at as updatedAt
        FROM download_jobs
        WHERE status = 'downloading'
        ORDER BY created_at ASC`,
        [],
        (row) => this.mapDownloadJobRow(row)
      );

      logger.info(`Found ${activeJobs.length} active downloads in database`);

      for (const job of activeJobs) {
        logger.info(`Loading active download: ${job.itemName} (${job.progress}%)`);
        const abortController = new AbortController();
        this.activeDownloads.set(job.id, {
          job,
          abortController,
          lastProgressAt: Date.now(),
          lastBytes: job.downloadedBytes || 0
        });

        await this.updateJobStatus(job.id, 'pending');
      }

      logger.info(`Loaded ${this.activeDownloads.size} active downloads into memory`);
    } catch (error: unknown) {
      logger.error('Failed to load active downloads:', error);
    }
  }

  private startProcessingLoop(): void {
    logger.info('Starting download processing loop (5 second intervals)');
    setInterval(() => {
      logger.debug('Download processing loop tick');
      if (!this.isProcessing) {
        logger.debug('Not currently processing, calling processQueue()');
        this.processQueue();
      } else {
        logger.debug('Already processing, skipping this tick');
      }
    }, 5000); // Check every 5 seconds
  }

  private startHealthMonitor(): void {
    logger.info('Starting download health monitor (60 second intervals)');
    setInterval(() => {
      try {
        void this.monitorActiveDownloads();
      } catch (error) {
        logger.error('Download health monitor encountered an error:', error);
      }
    }, this.healthCheckIntervalMs);
  }

  private async monitorActiveDownloads(): Promise<void> {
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
      await this.logQueueMetrics();
    }
  }

  private handlePotentialStall(
    jobId: string,
    activeDownload: ActiveDownload,
    stallDurationMs: number,
    hasMadeProgress: boolean
  ): void {
    const stallSeconds = Math.round(stallDurationMs / 1000);
    logger.warn('[DownloadHealth] Detected stalled download', {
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
    } catch (abortError) {
      logger.error(`[DownloadHealth] Failed to abort stalled download ${activeDownload.job.itemName}`, abortError);
    }
  }

  private async logQueueMetrics(): Promise<void> {
    try {
      const stats = await this.getDownloadStats();
      const oldestPending = await this.db.fetchOne<{ itemName: string; createdAt: string }>(
        'DownloadManager.logQueueMetrics.oldestPending',
        `SELECT item_name as itemName, created_at as createdAt
         FROM download_jobs
         WHERE status = 'pending'
         ORDER BY created_at ASC
         LIMIT 1`
      );

      const oldestPendingAgeSeconds = oldestPending
        ? Math.round((Date.now() - new Date(oldestPending.createdAt).getTime()) / 1000)
        : 0;

      const activeSummaries = Array.from(this.activeDownloads.values()).map(active => ({
        jobId: active.job.id,
        itemName: active.job.itemName,
        progress: parseFloat((active.job.progress || 0).toFixed(2)),
        secondsSinceProgress: Math.round((Date.now() - active.lastProgressAt) / 1000)
      }));

      logger.info('[DownloadHealth] Queue snapshot', {
        totalJobs: stats.totalJobs,
        active: stats.activeJobs,
        pending: stats.pendingJobs,
        failed: stats.failedJobs,
        completed: stats.completedJobs,
        oldestPending: oldestPending ? oldestPending.itemName : null,
        oldestPendingAgeSeconds,
        activeSummaries,
        dbLatencyMs: this.db.getAverageLatencyMs()
      });

      if (stats.pendingJobs > 0 && stats.activeJobs === 0) {
        logger.warn('[DownloadHealth] Pending downloads detected with no active workers; triggering queue processing');
        setImmediate(() => this.processQueue());
      }
    } catch (error) {
      logger.error('[DownloadHealth] Failed to capture queue snapshot', error);
    }
  }

  private async processQueue(): Promise<void> {
    logger.debug(`=== PROCESSING DOWNLOAD QUEUE ===`);
    logger.debug(`Active downloads: ${this.activeDownloads.size}/${this.maxConcurrentDownloads}`);
    logger.debug(`Is processing: ${this.isProcessing}`);
    
    if (this.activeDownloads.size >= this.maxConcurrentDownloads) {
      logger.debug(`Max concurrent downloads reached, skipping queue processing`);
      return;
    }

    this.isProcessing = true;
    logger.debug(`Set isProcessing to true`);
    
    try {
      // Get pending jobs from database
      logger.debug(`Querying database for pending jobs...`);
      const pendingJobs = await this.db.fetch(
        'DownloadManager.processQueue.selectPendingJobs',
        `SELECT 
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
          started_at as startedAt,
          completed_at as completedAt,
          created_at as createdAt,
          updated_at as updatedAt
        FROM download_jobs 
        WHERE status = 'pending' 
        ORDER BY created_at ASC 
        LIMIT ?`,
        [this.maxConcurrentDownloads - this.activeDownloads.size],
        (row) => this.mapDownloadJobRow(row)
      );

      logger.debug(`Found ${pendingJobs.length} pending jobs to process`);
      
      if (pendingJobs.length === 0) {
        logger.debug(`No pending jobs found, queue processing complete`);
        return;
      }
      
      pendingJobs.forEach((job, index) => {
        logger.debug(`Pending job ${index + 1}:`);
        logger.debug(`  ID: ${job.id}`);
        logger.debug(`  Item: ${job.itemName}`);
        logger.debug(`  Progress: ${job.progress}%`);
        logger.debug(`  Status: ${job.status}`);
        logger.debug(`  Retry count: ${job.retryCount}/${job.maxRetries}`);
      });

      // Start downloads concurrently (without awaiting)
      const downloadPromises: Promise<void>[] = [];
      for (const job of pendingJobs) {
        if (this.activeDownloads.size >= this.maxConcurrentDownloads) {
          logger.debug(`Reached max concurrent downloads while processing queue`);
          break;
        }
        logger.debug(`Starting download for: ${job.itemName}`);
        // Don't await - let them run concurrently
        downloadPromises.push(this.startDownload(job));
      }
      
      logger.debug(`Initiated ${downloadPromises.length} download jobs`);
      // Don't wait for downloads to complete - they'll run in background
    } catch (error: unknown) {
      logger.error('Error processing download queue:', error);
    } finally {
      this.isProcessing = false;
      logger.debug(`Set isProcessing to false`);
    }
  }

  public async addDownloadJob(
    itemId: string,
    itemName: string,
    seriesName?: string,
    seasonNumber?: number,
    episodeNumber?: number,
    mediaSource?: EmbyMediaSource,
    targetDrive?: string,
    libraryId?: string,
    libraryName?: string,
    libraryType?: string,
    seriesId?: string
  ): Promise<string> {
    try {
      logger.info('=== ADD DOWNLOAD JOB ===');
      logger.info(`Item: ${itemName} (ID: ${itemId})`);
      logger.info(`Series: ${seriesName || 'N/A'}, Season: ${seasonNumber || 'N/A'}, Episode: ${episodeNumber || 'N/A'}`);
      logger.info(`Target drive: ${targetDrive || 'default'}`);
      logger.info(`Library context: ${libraryName || 'Unknown'} (${libraryId || 'N/A'})`);
      logger.info(`Series context: ${seriesName || 'N/A'} (${seriesId || 'N/A'})`);
      logger.info(`MediaSource provided: ${mediaSource ? 'Yes' : 'No'}`);

      // Get stream URL - use provided mediaSource or fetch it
      let streamUrl: string | null = null;

      if (mediaSource && mediaSource.Id) {
        // Use provided media source
        streamUrl = this.emby1.getDirectStreamUrl(itemId, mediaSource.Id);
        logger.info(`Generated stream URL from media source: ${streamUrl}`);
      } else {
        logger.info(`No media source provided, attempting to fetch stream URL for ${itemId}`);
        // Try to fetch item details (may fail with CDN)
        streamUrl = await this.getStreamUrl(itemId);
        logger.info(`Stream URL fetch result: ${streamUrl ? 'SUCCESS' : 'FAILED'}`);

        // If all else fails, try a direct stream URL (works for most items)
        if (!streamUrl) {
          logger.info(`Attempting fallback direct stream URL for ${itemId}`);
          // Generate a direct stream URL without MediaSource ID
          streamUrl = this.emby1.getDirectStreamUrl(itemId, `mediasource_${itemId}`);
          logger.info(`Fallback stream URL generated: ${streamUrl}`);
        }
      }

      if (!streamUrl) {
        logger.error(`Failed to get stream URL for ${itemName} (${itemId})`);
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
        logger.info(`Resolved drive label: ${targetDriveName}`);
      }
      if (normalizedLibraryName || normalizedLibraryId) {
        logger.info(`Resolved library association: ${normalizedLibraryName || 'Unknown'} (${normalizedLibraryId || 'N/A'})`);
      }

      // Create folder structure on the selected drive
      const targetPath = this.createTargetPath(itemName, seriesName, seasonNumber, episodeNumber, selectedDrive);
      
      // Create download job
      const jobId = `download_${Date.now()}_${itemId}`;
      const job: Partial<DownloadJob> = {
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
      await this.db.run(
        'DownloadManager.addDownloadJob.insert',
        `INSERT INTO download_jobs (
          id, item_id, item_name, series_name, series_id, season_number, episode_number,
          source_url, target_path, target_drive, target_drive_name,
          library_id, library_name, library_type,
          downloaded_bytes, status, progress,
          retry_count, max_retries, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        , [
          job.id,
          job.itemId,
          job.itemName,
          job.seriesName,
          job.seriesId || null,
          job.seasonNumber,
          job.episodeNumber,
          job.sourceUrl,
          job.targetPath,
          job.targetDrive || null,
          job.targetDriveName || null,
          job.libraryId || null,
          job.libraryName || null,
          job.libraryType || null,
          job.downloadedBytes,
          job.status,
          job.progress,
          job.retryCount,
          job.maxRetries,
          job.createdAt?.toISOString() || new Date().toISOString()
        ]
      );

      logger.info(`Added download job ${jobId} for ${itemName}`);
      this.emit('jobAdded', job);

      // Kick the queue so the new job starts without waiting for the next poll
      setImmediate(() => this.processQueue());
      
      return jobId;
    } catch (error) {
      logger.error(`Failed to add download job for ${itemName}:`, error);
      throw error;
    }
  }

  private createTargetPath(
    itemName: string,
    seriesName?: string,
    seasonNumber?: number,
    episodeNumber?: number,
    basePath?: string
  ): string {
    let targetPath = basePath || this.baseMountPath;
    
    if (seriesName) {
      // TV Show structure: /SeriesName/Season X/Episode.mp4
      const sanitizedSeriesName = this.sanitizeFilename(seriesName);
      targetPath = path.join(targetPath, sanitizedSeriesName);
      
      if (seasonNumber !== undefined) {
        targetPath = path.join(targetPath, `Season ${seasonNumber}`);
      }
      
      if (episodeNumber !== undefined) {
        const episodeFilename = `${sanitizedSeriesName} - S${String(seasonNumber).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')} - ${this.sanitizeFilename(itemName)}.mp4`;
        targetPath = path.join(targetPath, episodeFilename);
      } else {
        targetPath = path.join(targetPath, `${this.sanitizeFilename(itemName)}.mp4`);
      }
    } else {
      // Movie or standalone content
      targetPath = path.join(targetPath, `${this.sanitizeFilename(itemName)}.mp4`);
    }
    
    return targetPath;
  }

  private async resolveDriveLabel(drivePath?: string): Promise<string | undefined> {
    if (!drivePath) {
      return undefined;
    }

    try {
      const info = await this.driveManager.getDriveInfo(drivePath);
      if (info?.name) {
        return info.name;
      }
    } catch (error) {
      logger.debug(`Unable to resolve drive label for ${drivePath}`, error);
    }

    return path.basename(drivePath) || drivePath;
  }

  private sanitizeFilename(filename: string): string {
    return filename
      .replace(/[<>:"/\\|?*]/g, '') // Remove invalid characters
      .replace(/\s+/g, ' ') // Normalize spaces
      .trim();
  }

  private async getStreamUrl(itemId: string): Promise<string | null> {
    try {
      logger.info(`Attempting to get stream URL for item ${itemId}`);
      const item = await this.emby1.getItem(itemId);
      logger.info(`Got item details: ${item ? 'Success' : 'Failed'}`);

      if (item.MediaSources && item.MediaSources.length > 0) {
        const mediaSource = item.MediaSources[0];
        logger.info(`Found ${item.MediaSources.length} media sources, using first one: ${mediaSource.Id}`);
        const streamUrl = this.emby1.getDirectStreamUrl(itemId, mediaSource.Id);
        logger.info(`Generated stream URL: ${streamUrl}`);
        return streamUrl;
      }

      logger.warn(`No media sources found for item ${itemId}`);
      return null;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      logger.error(`Failed to get stream URL for item ${itemId}: ${message}`);
      if (isAxiosError(error)) {
        logger.error('Error details', {
          status: error.response?.status,
          data: error.response?.data,
        });
      }
      return null;
    }
  }

  private async startDownload(job: DownloadJob): Promise<void> {
    try {
      logger.info(`Starting download for ${job.itemName}`);
      
      // Update status to downloading
      await this.updateJobStatus(job.id, 'downloading');
      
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
      const fileExists = fs.existsSync(job.targetPath);
      
      if (fileExists) {
        // Check for corruption indicators
        const stats = fs.statSync(job.targetPath);
        // Consider file corrupt if:
        // 1. Size is 0
        // 2. Size is suspiciously small (< 1MB for video files)
        // 3. Size doesn't match expected if we know it
        if (stats.size === 0 || stats.size < 1048576) {
          logger.info(`Existing file ${job.targetPath} appears corrupt (size: ${stats.size}), will overwrite`);
          // Delete corrupt file before re-download
          fs.unlinkSync(job.targetPath);
        } else if (job.fileSize && Math.abs(stats.size - job.fileSize) > 1024) {
          logger.info(`Existing file ${job.targetPath} size mismatch (expected: ${job.fileSize}, actual: ${stats.size}), will overwrite`);
          // Delete mismatched file before re-download
          fs.unlinkSync(job.targetPath);
        } else {
          logger.info(`File already exists and appears valid: ${job.targetPath}`);
          await this.updateJobStatus(job.id, 'completed', undefined, 'File already exists');
          this.activeDownloads.delete(job.id);
          return;
        }
      }
      
      // Create directory if it doesn't exist
      const targetDir = path.dirname(job.targetPath);
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }

      // Start download with progress tracking (don't await here)
      void this.performDownload(job, abortController);
      
    } catch (error: unknown) {
      logger.error(`Failed to start download for ${job.itemName}:`, error);
      void this.logDownloadError(job, error);
      this.activeDownloads.delete(job.id);
    }
  }
  
  private async performDownload(job: DownloadJob, abortController: AbortController): Promise<void> {
    try {
      // Start download with progress tracking
      const response = await axios({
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
        await this.updateJobFileSize(job.id, totalSize);
      }

      // Create write stream with temporary file
      const tempPath = `${job.targetPath}.downloading`;
      const writeStream = createWriteStream(tempPath);

      // Track download progress
      let downloadedBytes = 0;
      let lastUpdate = Date.now();
      
      response.data.on('data', (chunk: Buffer) => {
        downloadedBytes += chunk.length;
        const now = Date.now();
        
        if (now - lastUpdate > 1000) { // Update every second
          const progress = totalSize > 0 ? (downloadedBytes / totalSize) * 100 : 0;
          const speed = this.calculateSpeed(job.id, downloadedBytes);
          void this.updateJobProgress(job.id, progress, downloadedBytes, speed);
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
      await pipeline(response.data, writeStream);

      // Rename temp file to final name
      fs.renameSync(tempPath, job.targetPath);
      
      // Get actual file size and update progress to 100%
      const fileStats = fs.statSync(job.targetPath);
      const actualFileSize = fileStats.size;
      await this.updateJobProgress(job.id, 100, actualFileSize, 0);

      // Update job as completed
      await this.updateJobStatus(job.id, 'completed', new Date());
      this.activeDownloads.delete(job.id);
      this.downloadStats.delete(job.id);
      this.abortReasons.delete(job.id);
      
      logger.info(`Download completed: ${job.itemName} -> ${job.targetPath}`);
      this.emit('completed', { jobId: job.id, targetPath: job.targetPath });
      
    } catch (error: unknown) {
      const activeDownload = this.activeDownloads.get(job.id);
      const abortReason = this.abortReasons.get(job.id);
      this.abortReasons.delete(job.id);

      const lastProgressAt = activeDownload?.lastProgressAt || Date.now();
      const stallDurationMs = Date.now() - lastProgressAt;

      if (abortReason === 'stalled') {
        const stallSeconds = Math.round(stallDurationMs / 1000);
        logger.warn('[DownloadHealth] Download aborted due to stall', {
          jobId: job.id,
          itemName: job.itemName,
          progress: parseFloat((job.progress || 0).toFixed(2)),
          downloadedBytes: job.downloadedBytes,
          stallSeconds
        });

        const stallError = new Error(`Download stalled for ${stallSeconds} seconds without progress`);
        (stallError as Error & { code?: string }).code = 'DOWNLOAD_STALLED';
        void this.logDownloadError(job, stallError);

        const latestJob = await this.getJob(job.id);
        const retryCount = latestJob?.retryCount ?? job.retryCount ?? 0;
        const maxRetries = latestJob?.maxRetries ?? job.maxRetries ?? 3;

        if (retryCount < maxRetries) {
          await this.incrementRetryCount(job.id);
          await this.updateJobStatus(job.id, 'pending', undefined, 'Requeued after stall detection');
          logger.info(`[DownloadHealth] Re-queued stalled job ${job.itemName} (retry ${retryCount + 1}/${maxRetries})`);
          setImmediate(() => this.processQueue());
        } else {
          await this.updateJobStatus(job.id, 'failed', undefined, 'Download stalled - max retries reached');
          logger.error(`[DownloadHealth] Marked job ${job.itemName} as failed after repeated stalls`);
          this.emit('failed', { jobId: job.id, error: 'Download stalled - max retries reached' });
        }
      } else if (abortReason === 'cancelled') {
        logger.info(`Download cancelled for ${job.itemName}`);
        // cancelDownload already updated status and cleaned partial file
      } else {
        logger.error(`Download failed for ${job.itemName}:`, error);
        void this.logDownloadError(job, error);

        const latestJob = await this.getJob(job.id);
        const retryCount = latestJob?.retryCount ?? job.retryCount ?? 0;
        const maxRetries = latestJob?.maxRetries ?? job.maxRetries ?? 3;

        if (retryCount < maxRetries) {
          logger.info(`Retrying download for ${job.itemName} (${retryCount + 1}/${maxRetries})`);
          await this.incrementRetryCount(job.id);
          await this.updateJobStatus(job.id, 'pending');
        } else {
          const errorMessage = error instanceof Error ? error.message : 'Download failed';
          await this.updateJobStatus(job.id, 'failed', undefined, errorMessage);
          this.emit('failed', { jobId: job.id, error: errorMessage });
      }
    }

      this.activeDownloads.delete(job.id);
      this.downloadStats.delete(job.id);

      const tempPath = `${job.targetPath}.downloading`;
      if (fs.existsSync(tempPath)) {
        fs.unlinkSync(tempPath);
      }
    }
  }

  private calculateSpeed(jobId: string, currentBytes: number): number {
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

  private calculateETA(downloadedBytes: number, totalBytes: number, speedBytesPerSec: number): string | null {
    if (!speedBytesPerSec || speedBytesPerSec <= 0 || !totalBytes || downloadedBytes >= totalBytes) {
      return null;
    }
    
    const remainingBytes = totalBytes - downloadedBytes;
    const remainingSeconds = Math.round(remainingBytes / speedBytesPerSec);
    
    if (remainingSeconds < 60) {
      return `${remainingSeconds}s`;
    } else if (remainingSeconds < 3600) {
      const minutes = Math.floor(remainingSeconds / 60);
      const seconds = remainingSeconds % 60;
      return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
    } else {
      const hours = Math.floor(remainingSeconds / 3600);
      const minutes = Math.floor((remainingSeconds % 3600) / 60);
      return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
    }
  }

  private async updateJobStatus(jobId: string, status: string, completedAt?: Date, error?: string): Promise<void> {
    await this.db.run(
      'DownloadManager.updateJobStatus',
      `UPDATE download_jobs 
       SET status = ?, completed_at = ?, error_message = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [status, completedAt?.toISOString() || null, error || null, jobId]
    );
  }

  private async updateJobProgress(jobId: string, progress: number, downloadedBytes: number, speed: number): Promise<void> {
    logger.debug(`=== UPDATING DOWNLOAD PROGRESS ===`);
    logger.debug(`Job ID: ${jobId}`);
    logger.debug(`Progress: ${progress.toFixed(2)}%`);
    logger.debug(`Downloaded bytes: ${downloadedBytes}`);
    logger.debug(`Speed: ${speed} bytes/sec (${(speed / 1024 / 1024).toFixed(2)} MB/s)`);
    
    const rowsAffected = await this.db.run(
      'DownloadManager.updateJobProgress',
      `UPDATE download_jobs 
       SET progress = ?, downloaded_bytes = ?, speed = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [progress, downloadedBytes, speed, jobId]
    );

    logger.debug(`Database update result: ${rowsAffected} rows affected`);
    
    // Also update the in-memory job if it exists
    const activeDownload = this.activeDownloads.get(jobId);
    if (activeDownload) {
      activeDownload.job.progress = progress;
      activeDownload.job.downloadedBytes = downloadedBytes;
      activeDownload.job.speed = speed; // Keep as number (bytes/sec)
      activeDownload.lastProgressAt = Date.now();
      activeDownload.lastBytes = downloadedBytes;
      logger.debug(`Updated in-memory job for ${jobId}`);
      logger.debug(`  New progress: ${activeDownload.job.progress}%`);
      logger.debug(`  New downloaded bytes: ${activeDownload.job.downloadedBytes}`);
      logger.debug(`  New speed: ${activeDownload.job.speed} bytes/sec`);
    } else {
      logger.debug(`No in-memory job found for ${jobId}`);
    }
  }

  private async updateJobFileSize(jobId: string, fileSize: number): Promise<void> {
    await this.db.run(
      'DownloadManager.updateJobFileSize',
      `UPDATE download_jobs 
       SET file_size = ?
       WHERE id = ?`,
      [fileSize, jobId]
    );
  }

  private async incrementRetryCount(jobId: string): Promise<void> {
    await this.db.run(
      'DownloadManager.incrementRetryCount',
      `UPDATE download_jobs 
       SET retry_count = retry_count + 1
       WHERE id = ?`,
      [jobId]
    );
  }

  private updateProgress(jobId: string, progressEvent: AxiosProgressEvent): void {
    // This method is called by axios progress events
    logger.debug(`=== AXIOS PROGRESS UPDATE ===`);
    logger.debug(`Job ID: ${jobId}`);
    logger.debug(`Progress event:`, {
      loaded: progressEvent.loaded,
      total: progressEvent.total,
      lengthComputable: progressEvent.lengthComputable
    });
    
    if (progressEvent.total) {
      const progress = (progressEvent.loaded / progressEvent.total) * 100;
      logger.debug(`Calculated progress: ${progress.toFixed(2)}%`);
      
      logger.debug(`Emitting progress event for ${jobId}`);
      this.emit('progress', {
        jobId,
        progress,
        loaded: progressEvent.loaded,
        total: progressEvent.total
      });
      logger.debug(`Progress event emitted successfully`);
    } else {
      logger.debug(`No total size available in progress event for ${jobId}`);
    }
  }

  public async cancelDownload(jobId: string): Promise<void> {
    const activeDownload = this.activeDownloads.get(jobId);
    if (activeDownload) {
      this.abortReasons.set(jobId, 'cancelled');
      activeDownload.abortController.abort();
      this.activeDownloads.delete(jobId);
      this.downloadStats.delete(jobId);
    }
    
    await this.updateJobStatus(jobId, 'cancelled');
    
    // Clean up partial file
    const job = await this.db.fetchOne<{ target_path: string }>(
      'DownloadManager.cancelDownload.lookupJob',
      'SELECT target_path FROM download_jobs WHERE id = ?',
      [jobId]
    );
    if (job?.target_path) {
      const tempPath = `${job.target_path}.downloading`;
      if (fs.existsSync(tempPath)) {
        fs.unlinkSync(tempPath);
      }
    }
  }

  public getActiveDownloads(): DownloadJob[] {
    logger.debug('=== GETTING ACTIVE DOWNLOADS (DOWNLOAD MANAGER) ===');
    logger.debug(`Active downloads map size: ${this.activeDownloads.size}`);
    
    const activeJobs = Array.from(this.activeDownloads.values()).map((d) => d.job);
    
    logger.debug(`Returning ${activeJobs.length} active downloads:`);
    activeJobs.forEach((job, index) => {
      logger.debug(`Download ${index + 1}:`);
      logger.debug(`  ID: ${job.id}`);
      logger.debug(`  Item: ${job.itemName}`);
      logger.debug(`  Status: ${job.status}`);
      logger.debug(`  Progress: ${job.progress}%`);
      logger.debug(`  Speed: ${job.speed || 'N/A'}`);
      logger.debug(`  File size: ${job.fileSize || 'N/A'}`);
      logger.debug(`  Downloaded bytes: ${job.downloadedBytes}`);
    });
    
    // Transform to frontend format (snake_case)
    const toISOString = (value?: Date | string | null): string | null => {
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
      target_directory: path.dirname(job.targetPath),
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
    
    logger.debug(`Transformed jobs for frontend:`, transformedJobs.length > 0 ? transformedJobs[0] : 'none');
    return transformedJobs;
  }

  public async getDownloadStats(): Promise<DownloadStats> {
    const stats = await this.db.fetchOne(
      'DownloadManager.getDownloadStats',
      `SELECT 
        COUNT(*) as total_jobs,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed_jobs,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed_jobs,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending_jobs,
        SUM(CASE WHEN status = 'downloading' THEN 1 ELSE 0 END) as active_jobs,
        SUM(downloaded_bytes) as total_bytes_downloaded
       FROM download_jobs`
    );

    const totalJobs = stats?.total_jobs ?? 0;
    const completedJobs = stats?.completed_jobs ?? 0;
    const failedJobs = stats?.failed_jobs ?? 0;
    const pendingJobs = stats?.pending_jobs ?? 0;
    const activeJobs = stats?.active_jobs ?? 0;
    const totalBytesDownloaded = stats?.total_bytes_downloaded ?? 0;
    const successRate = totalJobs > 0 ? (completedJobs / totalJobs) * 100 : 0;

    return {
      totalJobs,
      completedJobs,
      failedJobs,
      pendingJobs,
      activeJobs,
      totalBytesDownloaded,
      averageSpeed: 0,
      successRate,
    };
  }

  public async getJobHistory(limit: number = 50): Promise<DownloadJob[]> {
    const result = await this.getJobHistoryPaginated(limit, 0);
    return result.items;
  }

  public async getJobHistoryPaginated(limit: number, offset: number): Promise<{ items: DownloadJob[]; total: number }> {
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

    const totalRow = await this.db.fetchOne<{ total: number }>(
      'DownloadManager.getJobHistoryPaginated.count',
      'SELECT COUNT(*) as total FROM download_jobs'
    );

    const rows = await this.db.fetch(
      'DownloadManager.getJobHistoryPaginated.items',
      limit > 0 ? `${baseSelect} LIMIT ? OFFSET ?` : baseSelect,
      limit > 0 ? [limit, offset] : [],
      (row) => this.mapDownloadJobRow(row)
    );

    return {
      items: rows,
      total: totalRow?.total || 0
    };
  }

  public async getJob(jobId: string): Promise<DownloadJob | null> {
    const job = await this.db.fetchOne(
      'DownloadManager.getJob',
      `SELECT 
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
        started_at as startedAt,
        completed_at as completedAt,
        created_at as createdAt,
        updated_at as updatedAt
      FROM download_jobs 
      WHERE id = ?`,
      [jobId],
      (row) => this.mapDownloadJobRow(row)
    );

    return job ?? null;
  }

  public async retryFailedJobs(): Promise<void> {
    const failedJobs = await this.db.fetch(
      'DownloadManager.retryFailedJobs',
      `SELECT 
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
        error_message as error,
        started_at as startedAt,
        completed_at as completedAt,
        created_at as createdAt,
        updated_at as updatedAt
       FROM download_jobs 
       WHERE status = 'failed' AND retry_count < max_retries`,
      [],
      (row) => this.mapDownloadJobRow(row)
    );

    for (const job of failedJobs) {
      await this.updateJobStatus(job.id, 'pending');
      logger.info(`Retrying failed job: ${job.itemName}`);
    }
  }

  public async getCompletedJobsBySeries(seriesId: string): Promise<DownloadJob[]> {
    if (!seriesId) {
      return [];
    }

    const jobs = await this.db.fetch(
      'DownloadManager.getCompletedJobsBySeries',
      `SELECT 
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
        started_at as startedAt,
        completed_at as completedAt,
        created_at as createdAt,
        updated_at as updatedAt
       FROM download_jobs
       WHERE series_id = ? AND status = 'completed'
       ORDER BY datetime(COALESCE(updated_at, created_at)) DESC`,
      [seriesId],
      (row) => this.mapDownloadJobRow(row)
    );

    return jobs;
  }

  public async getPreferredDriveForSeries(seriesId: string): Promise<{ drivePath: string; driveName?: string } | null> {
    if (!seriesId) {
      return null;
    }

    const row = await this.db.fetchOne<{ drivePath: string; driveName?: string }>(
      'DownloadManager.getPreferredDriveForSeries',
      `SELECT target_drive as drivePath,
              target_drive_name as driveName,
              COUNT(*) as usageCount
       FROM download_jobs
       WHERE series_id = ?
         AND status = 'completed'
         AND target_drive IS NOT NULL
       GROUP BY target_drive, target_drive_name
       ORDER BY usageCount DESC
       LIMIT 1`,
      [seriesId]
    );

    if (row && row.drivePath) {
      return row;
    }

    return null;
  }

  public async retrySingleJob(jobId: string): Promise<void> {
    const job = await this.db.fetchOne(
      'DownloadManager.retrySingleJob.lookup',
      `SELECT 
        id,
        item_name as itemName,
        retry_count as retryCount,
        max_retries as maxRetries,
        status
       FROM download_jobs 
       WHERE id = ?`,
      [jobId]
    );

    if (job && job.status === 'failed') {
      await this.updateJobStatus(jobId, 'pending');
      await this.db.run(
        'DownloadManager.retrySingleJob.resetCounters',
        'UPDATE download_jobs SET retry_count = 0, error_message = NULL WHERE id = ?',
        [jobId]
      );
      logger.info(`Retrying single job: ${job.itemName}`);
    }
  }

  public async clearCompletedJobs(): Promise<void> {
    await this.db.run('DownloadManager.clearCompletedJobs', 'DELETE FROM download_jobs WHERE status = "completed"');
    logger.info('Cleared completed download jobs');
  }

  public async testNetworkDrive(): Promise<boolean> {
    try {
      const testPath = path.join(this.baseMountPath, '.test_write');
      fs.writeFileSync(testPath, 'test');
      fs.unlinkSync(testPath);
      logger.info('Network drive is accessible and writable');
      return true;
    } catch (error: unknown) {
      logger.error('Network drive test failed:', error);
      return false;
    }
  }

  private async logDownloadError(job: DownloadJob, error: unknown): Promise<void> {
    try {
      const errorType = this.determineErrorType(error);
      const errorCode = this.extractErrorCode(error);
      const stackTrace = error instanceof Error && error.stack ? error.stack : '';
      const contextPayload = {
        sourceUrl: job.sourceUrl,
        targetPath: job.targetPath,
        fileSize: job.fileSize,
        downloadedBytes: job.downloadedBytes,
        progress: job.progress,
        axios: isAxiosError(error)
          ? {
              status: error.response?.status,
              headers: error.response?.headers,
            }
          : null,
      };

      await this.db.run(
        'DownloadManager.logDownloadError.insert',
        `INSERT INTO download_error_log (
          job_id, error_type, error_code, error_message, stack_trace,
          item_name, series_name, season_number, episode_number,
          retry_count, context
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          job.id,
          errorType,
          errorCode,
          error instanceof Error ? error.message : 'Unknown error',
          stackTrace,
          job.itemName,
          job.seriesName ?? null,
          job.seasonNumber ?? null,
          job.episodeNumber ?? null,
          job.retryCount,
          JSON.stringify(contextPayload),
        ]
      );

      logger.error(`Logged download error for ${job.itemName}:`, {
        type: errorType,
        code: errorCode,
        message: error instanceof Error ? error.message : String(error),
        retryCount: job.retryCount,
      });
    } catch (logError: unknown) {
      logger.error('Failed to log download error:', logError);
    }
  }

  private determineErrorType(error: unknown): string {
    if (typeof error === 'object' && error !== null) {
      const code = (error as { code?: unknown }).code;
      if (code === 'DOWNLOAD_STALLED') return 'DOWNLOAD_STALLED';
      if (code === 'ENOENT') return 'FILE_NOT_FOUND';
      if (code === 'EACCES') return 'PERMISSION_DENIED';
      if (code === 'ENOSPC') return 'DISK_FULL';
      if (code === 'ETIMEDOUT') return 'TIMEOUT';
      if (code === 'ECONNREFUSED') return 'CONNECTION_REFUSED';
      if (code === 'ECONNRESET') return 'CONNECTION_RESET';
    }
    if (isAxiosError(error)) {
      const status = error.response?.status;
      if (status === 404) return 'HTTP_NOT_FOUND';
      if (status === 401) return 'HTTP_UNAUTHORIZED';
      if (status === 403) return 'HTTP_FORBIDDEN';
      if (status && status >= 500) return 'HTTP_SERVER_ERROR';
      if (status && status >= 400) return 'HTTP_CLIENT_ERROR';
      return 'NETWORK_ERROR';
    }
    return 'UNKNOWN_ERROR';
  }

  private extractErrorCode(error: unknown): string {
    if (isAxiosError(error)) {
      if (error.response?.status) {
        return String(error.response.status);
      }
      if (error.code) {
        return String(error.code);
      }
    }
    if (typeof error === 'object' && error !== null && 'code' in error && (error as { code?: unknown }).code) {
      return String((error as { code?: unknown }).code);
    }
    return 'UNKNOWN';
  }

  public async getErrorLogs(limit: number = 100, jobId?: string): Promise<Record<string, unknown>[]> {
    const query = `
      SELECT * FROM download_error_log 
      ${jobId ? 'WHERE job_id = ?' : ''}
      ORDER BY timestamp DESC 
      LIMIT ?
    `;

    return this.db.fetch(
      'DownloadManager.getErrorLogs',
      query,
      jobId ? [jobId, limit] : [limit]
    );
  }

  public async getErrorSummary(): Promise<{
    errorTypes: Record<string, unknown>[];
    recentErrorCount: number;
    failedSeries: Record<string, unknown>[];
  }> {
    const errorTypes = await this.db.fetch(
      'DownloadManager.getErrorSummary.types',
      `SELECT 
        error_type,
        COUNT(*) as count,
        MAX(timestamp) as last_occurrence
       FROM download_error_log
       WHERE timestamp > datetime('now', '-7 days')
       GROUP BY error_type
       ORDER BY count DESC`
    );

    const recentErrors = await this.db.fetchOne<{ count: number }>(
      'DownloadManager.getErrorSummary.recentCount',
      `SELECT COUNT(*) as count
       FROM download_error_log
       WHERE timestamp > datetime('now', '-1 hour')`
    );

    const failedSeries = await this.db.fetch(
      'DownloadManager.getErrorSummary.failedSeries',
      `SELECT 
        series_name,
        COUNT(DISTINCT episode_number) as failed_episodes
       FROM download_error_log
       WHERE series_name IS NOT NULL
         AND timestamp > datetime('now', '-7 days')
       GROUP BY series_name
       ORDER BY failed_episodes DESC
       LIMIT 10`
    );

    return {
      errorTypes,
      recentErrorCount: recentErrors?.count ?? 0,
      failedSeries,
    };
  }

  public async verifyDownload(jobId: string): Promise<{ valid: boolean; reason?: string }> {
    try {
      const job = await this.getJob(jobId);
      if (!job) {
        return { valid: false, reason: 'Job not found' };
      }

      if (job.status !== 'completed') {
        return { valid: false, reason: `Job status is ${job.status}` };
      }

      // Check if file exists
      if (!fs.existsSync(job.targetPath)) {
        return { valid: false, reason: 'File does not exist' };
      }

      // Check file size
      const stats = fs.statSync(job.targetPath);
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
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unknown verification error';
      logger.error(`Failed to verify download ${jobId}:`, error);
      return { valid: false, reason: message };
    }
  }

  public async verifyAllDownloads(): Promise<{
    total: number;
    valid: number;
    invalid: number;
    errors: Array<{ jobId: string; reason: string }>
  }> {
    const completedJobs = await this.db.fetch<{ id: string }>(
      'DownloadManager.verifyAllDownloads.completedJobs',
      `SELECT id FROM download_jobs WHERE status = 'completed'`
    );

    const results = {
      total: completedJobs.length,
      valid: 0,
      invalid: 0,
      errors: [] as Array<{ jobId: string; reason: string }>
    };

    for (const job of completedJobs) {
      const verification = await this.verifyDownload(job.id);
      if (verification.valid) {
        results.valid += 1;
      } else {
        results.invalid += 1;
        results.errors.push({
          jobId: job.id,
          reason: verification.reason ?? 'Unknown reason',
        });
      }
    }

    return results;
  }

  public getDriveManager(): DriveManager {
    return this.driveManager;
  }
}

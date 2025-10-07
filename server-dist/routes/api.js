"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createApiRouter = createApiRouter;
const express_1 = require("express");
const axios_1 = __importDefault(require("axios"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const child_process_1 = require("child_process");
const util_1 = require("util");
const logger_1 = require("../utils/logger");
const emby_client_1 = require("../services/emby-client");
const smart_sync_1 = require("../services/smart-sync");
const streaming_proxy_1 = require("../services/streaming-proxy");
const file_transfer_service_1 = require("../services/file-transfer-service");
function createApiRouter(contentSync, db, authService, authMiddleware) {
    const router = (0, express_1.Router)();
    const execAsync = (0, util_1.promisify)(child_process_1.exec);
    const fileTransferService = new file_transfer_service_1.FileTransferService(db);
    // Health check endpoint (no auth required)
    router.get('/health', (_req, res) => {
        res.json({ status: 'healthy', timestamp: new Date().toISOString() });
    });
    router.post('/auth/login', async (req, res) => {
        try {
            const { username, password } = req.body;
            if (!username || !password) {
                return res.status(400).json({ error: 'Username and password required' });
            }
            const token = await authService.authenticate(username, password);
            if (!token) {
                return res.status(401).json({ error: 'Invalid credentials' });
            }
            res.json({ token });
        }
        catch (error) {
            logger_1.logger.error('Login error', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });
    router.post('/auth/change-password', authMiddleware, async (req, res) => {
        try {
            const { currentPassword, newPassword } = req.body;
            if (!currentPassword || !newPassword) {
                return res.status(400).json({ error: 'Current and new password required' });
            }
            const success = await authService.changePassword(req.user.username, currentPassword, newPassword);
            if (!success) {
                return res.status(400).json({ error: 'Invalid current password' });
            }
            res.json({ message: 'Password changed successfully' });
        }
        catch (error) {
            logger_1.logger.error('Change password error', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });
    router.get('/content/series', authMiddleware, async (_req, res) => {
        try {
            const series = db.getSeriesWithCounts();
            res.json(series);
        }
        catch (error) {
            logger_1.logger.error('Get series error', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });
    router.get('/content/series/:seriesId/seasons', authMiddleware, async (req, res) => {
        try {
            const { seriesId } = req.params;
            const seasons = db.getSeasonsForSeries(seriesId);
            res.json(seasons);
        }
        catch (error) {
            logger_1.logger.error('Get seasons error', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });
    router.get('/content/series/:seriesId/storage-status', authMiddleware, async (req, res) => {
        try {
            const { seriesId } = req.params;
            const seriesRecord = db.getSyncedContentByEmby1Id(seriesId);
            let seriesName = seriesRecord?.name;
            let libraryId = seriesRecord?.library_id || undefined;
            if (!seriesName) {
                try {
                    const seriesItem = await emby1Client.getItem(seriesId);
                    seriesName = seriesItem?.Name || `Series ${seriesId}`;
                    if (!libraryId && seriesItem?.ParentId) {
                        libraryId = seriesItem.ParentId;
                    }
                }
                catch (lookupError) {
                    logger_1.logger.warn(`Failed to fetch metadata for series ${seriesId} from Emby 1`, lookupError);
                    seriesName = undefined;
                }
            }
            const LibraryDriveMapper = require('../services/library-drive-mapper').LibraryDriveMapper;
            const driveManager = smartSync.downloadManager.getDriveManager();
            const libraryDriveMapper = new LibraryDriveMapper(db, driveManager, emby2Client);
            const libraryMappings = libraryId ? libraryDriveMapper.getMappingsForLibrary(libraryId) : [];
            const mappedDestination = libraryMappings.find((mapping) => mapping.isActive)?.destinationPath || libraryMappings[0]?.destinationPath || libraryMappings[0]?.drivePath || null;
            const completedJobs = smartSync.downloadManager.getCompletedJobsBySeries(seriesId);
            const jobInfoByEpisodeId = new Map();
            const parseTimestamp = (value) => {
                if (!value)
                    return 0;
                const date = new Date(value);
                return Number.isNaN(date.getTime()) ? 0 : date.getTime();
            };
            for (const job of completedJobs) {
                const timestamp = parseTimestamp(job.updatedAt) || parseTimestamp(job.completedAt) || parseTimestamp(job.createdAt) || 0;
                const existing = jobInfoByEpisodeId.get(job.itemId);
                if (existing && existing.timestamp > timestamp) {
                    continue;
                }
                let exists = false;
                let size;
                if (job.targetPath) {
                    try {
                        const stats = await fs_1.default.promises.stat(job.targetPath);
                        exists = stats.isFile();
                        size = exists ? stats.size : undefined;
                    }
                    catch (error) {
                        exists = false;
                        size = undefined;
                    }
                }
                jobInfoByEpisodeId.set(job.itemId, { job, exists, size, timestamp });
            }
            const preferredDrive = smartSync.downloadManager.getPreferredDriveForSeries(seriesId);
            const preferredDrivePath = preferredDrive?.drivePath || mappedDestination || null;
            const preferredDriveName = preferredDrive?.driveName || libraryMappings.find((mapping) => mapping.isActive)?.driveName || libraryMappings[0]?.driveName || null;
            const driveInfoCache = new Map();
            const getDriveInfoCached = async (drivePath) => {
                if (!drivePath) {
                    return null;
                }
                if (driveInfoCache.has(drivePath)) {
                    return driveInfoCache.get(drivePath);
                }
                const info = await driveManager.getDriveInfo(drivePath);
                driveInfoCache.set(drivePath, info);
                return info;
            };
            const preferredDriveInfo = await getDriveInfoCached(preferredDrivePath || undefined);
            const notifications = [];
            if (!seriesRecord) {
                notifications.push('Series is not yet tracked in the synced content database. Recommendations use recent download history only.');
            }
            if (preferredDrive && preferredDrivePath && (!preferredDriveInfo || !preferredDriveInfo.isMounted)) {
                notifications.push(`Preferred drive ${preferredDrivePath} (${preferredDriveName || 'Unnamed'}) is not currently mounted. Please mount it before downloading additional episodes.`);
            }
            const seasons = await emby1Client.getSeasons(seriesId);
            if (!seriesName) {
                const derivedName = seasons[0]?.SeriesName
                    || (seasons[0]?.Name && seasons[0]?.Name.includes('Season') ? seasons[0]?.Name.replace(/season.*$/i, '').trim() : seasons[0]?.Name);
                seriesName = (derivedName && derivedName.length > 0) ? derivedName : `Series ${seriesId}`;
            }
            const seasonPayload = [];
            let totalEpisodesEmby1 = 0;
            let totalEpisodesPresent = 0;
            let totalEpisodesMissing = 0;
            let totalEpisodesMissingLocalOnly = 0;
            let totalEpisodesEmby2Only = 0;
            const emby2LocationMap = new Map();
            const emby2SeasonIndexCache = new Map();
            const emby2SeasonNumbers = new Set();
            const emby2EpisodesBySeasonNumber = new Map();
            const emby1SeasonNumbers = new Set();
            for (const season of seasons) {
                const seasonIndex = season.IndexNumber ?? season.ParentIndexNumber;
                if (typeof seasonIndex === 'number' && !Number.isNaN(seasonIndex)) {
                    emby1SeasonNumbers.add(seasonIndex);
                }
            }
            const extractEpisodeMatchIndex = (episode) => {
                const candidates = [
                    episode?.IndexNumber,
                    episode?.IndexNumberEnd,
                    episode?.AbsoluteEpisodeNumber,
                    episode?.AirsBeforeEpisodeNumber,
                    episode?.AirsAfterEpisodeNumber
                ];
                for (const value of candidates) {
                    if (typeof value === 'number' && !Number.isNaN(value)) {
                        return value;
                    }
                }
                return null;
            };
            const extractEpisodeDisplayIndex = (episode) => {
                const candidates = [
                    episode?.IndexNumber,
                    episode?.IndexNumberEnd,
                    episode?.AbsoluteEpisodeNumber,
                    episode?.ParentIndexNumber
                ];
                for (const value of candidates) {
                    if (typeof value === 'number' && !Number.isNaN(value)) {
                        return value;
                    }
                }
                return null;
            };
            const appendEmby2Location = (directory, seasonIndex) => {
                if (!directory)
                    return;
                const entry = emby2LocationMap.get(directory) || { count: 0, seasons: new Set() };
                entry.count += 1;
                if (seasonIndex !== undefined && !Number.isNaN(seasonIndex)) {
                    entry.seasons.add(seasonIndex);
                }
                emby2LocationMap.set(directory, entry);
            };
            const resolvedSeriesName = seriesName || `Series ${seriesId}`;
            let preloadedEmby2Seasons = null;
            try {
                let emby2SeriesId = seriesRecord?.emby2_item_id || null;
                if (!emby2SeriesId) {
                    const emby2Search = await emby2Client.searchContent(resolvedSeriesName);
                    const normalizedSeriesName = resolvedSeriesName.toLowerCase().replace(/\s+/g, ' ').trim();
                    const candidateMatches = emby2Search.filter(item => {
                        if (item.Type !== 'Series')
                            return false;
                        const normalizedItem = (item.Name || '').toLowerCase().replace(/\s+/g, ' ').trim();
                        return normalizedItem === normalizedSeriesName;
                    });
                    if (candidateMatches.length === 1) {
                        emby2SeriesId = candidateMatches[0].Id;
                    }
                    else if (candidateMatches.length > 1) {
                        let bestCandidate = null;
                        for (const candidate of candidateMatches) {
                            try {
                                const candidateSeasons = await emby2Client.getSeasons(candidate.Id);
                                const candidateSeasonNumbers = new Set();
                                let episodeEstimate = 0;
                                for (const candidateSeason of candidateSeasons) {
                                    const indexNumber = candidateSeason.IndexNumber ?? candidateSeason.ParentIndexNumber;
                                    if (typeof indexNumber === 'number' && !Number.isNaN(indexNumber)) {
                                        candidateSeasonNumbers.add(indexNumber);
                                    }
                                    const childCount = candidateSeason.ChildCount;
                                    if (typeof childCount === 'number' && !Number.isNaN(childCount)) {
                                        episodeEstimate += childCount;
                                    }
                                }
                                const overlap = Array.from(candidateSeasonNumbers).reduce((count, value) => (emby1SeasonNumbers.has(value) ? count + 1 : count), 0);
                                const seasonCount = candidateSeasonNumbers.size;
                                if (seriesRecord?.emby2_item_id && candidate.Id === seriesRecord.emby2_item_id) {
                                    bestCandidate = {
                                        id: candidate.Id,
                                        overlap,
                                        seasonCount,
                                        episodeEstimate,
                                        seasons: candidateSeasons
                                    };
                                    break;
                                }
                                const shouldReplace = () => {
                                    if (!bestCandidate) {
                                        return true;
                                    }
                                    if (overlap !== bestCandidate.overlap) {
                                        return overlap > bestCandidate.overlap;
                                    }
                                    if (seasonCount !== bestCandidate.seasonCount) {
                                        return seasonCount > bestCandidate.seasonCount;
                                    }
                                    if (episodeEstimate !== bestCandidate.episodeEstimate) {
                                        return episodeEstimate > bestCandidate.episodeEstimate;
                                    }
                                    return candidate.Id < bestCandidate.id;
                                };
                                if (shouldReplace()) {
                                    bestCandidate = {
                                        id: candidate.Id,
                                        overlap,
                                        seasonCount,
                                        episodeEstimate,
                                        seasons: candidateSeasons
                                    };
                                }
                            }
                            catch (candidateError) {
                                logger_1.logger.warn(`Failed to evaluate Emby 2 candidate ${candidate.Id} for series ${resolvedSeriesName}:`, candidateError);
                            }
                        }
                        if (bestCandidate) {
                            emby2SeriesId = bestCandidate.id;
                            preloadedEmby2Seasons = bestCandidate.seasons;
                        }
                        else if (candidateMatches.length > 0) {
                            emby2SeriesId = candidateMatches[0].Id;
                        }
                    }
                    else {
                        const matched = emby2Search.find(item => {
                            if (item.Type !== 'Series')
                                return false;
                            const normalizedItem = (item.Name || '').toLowerCase().replace(/\s+/g, ' ').trim();
                            return normalizedItem === normalizedSeriesName;
                        });
                        if (matched) {
                            emby2SeriesId = matched.Id;
                        }
                    }
                }
                if (emby2SeriesId) {
                    logger_1.logger.info(`Using Emby 2 series ${emby2SeriesId} for ${resolvedSeriesName}`);
                    const emby2Seasons = preloadedEmby2Seasons || await emby2Client.getSeasons(emby2SeriesId);
                    for (const season of emby2Seasons) {
                        const normalizedSeasonNumber = season.IndexNumber ?? season.ParentIndexNumber;
                        if (typeof normalizedSeasonNumber === 'number' && !Number.isNaN(normalizedSeasonNumber)) {
                            emby2SeasonNumbers.add(normalizedSeasonNumber);
                        }
                        emby2SeasonIndexCache.set(season.Id, normalizedSeasonNumber ?? 0);
                        const seasonEpisodes = await emby2Client.getEpisodes(season.Id);
                        for (const episode of seasonEpisodes) {
                            if (episode.Path) {
                                const directory = path_1.default.dirname(episode.Path);
                                appendEmby2Location(directory, emby2SeasonIndexCache.get(season.Id));
                            }
                            if (typeof normalizedSeasonNumber === 'number' && !Number.isNaN(normalizedSeasonNumber)) {
                                const matchIndex = extractEpisodeMatchIndex(episode);
                                if (matchIndex !== null) {
                                    let episodeSet = emby2EpisodesBySeasonNumber.get(normalizedSeasonNumber);
                                    if (!episodeSet) {
                                        episodeSet = new Set();
                                        emby2EpisodesBySeasonNumber.set(normalizedSeasonNumber, episodeSet);
                                    }
                                    episodeSet.add(matchIndex);
                                }
                            }
                        }
                    }
                }
            }
            catch (error) {
                logger_1.logger.warn(`Failed to analyze Emby 2 locations for series ${resolvedSeriesName}:`, error);
            }
            const recommendedDrivePath = preferredDrivePath || undefined;
            const recommendedDriveInfo = recommendedDrivePath ? await getDriveInfoCached(recommendedDrivePath) : null;
            for (const season of seasons) {
                const seasonId = season.Id;
                const seasonNumber = season.IndexNumber ?? season.ParentIndexNumber ?? 0;
                const seasonName = season.Name || `Season ${seasonNumber || ''}`;
                const episodes = await emby1Client.getEpisodes(seasonId);
                const episodePayload = [];
                let seasonPresent = 0;
                let seasonMissing = 0;
                let seasonMissingLocalOnly = 0;
                let seasonEmby2Only = 0;
                for (const episode of episodes) {
                    const episodeId = episode.Id;
                    const matchIndex = extractEpisodeMatchIndex(episode);
                    const displayIndex = extractEpisodeDisplayIndex(episode);
                    const jobInfo = jobInfoByEpisodeId.get(episodeId);
                    const hasLocalFile = jobInfo?.exists ?? false;
                    const job = jobInfo?.job;
                    const existsOnEmby2 = typeof matchIndex === 'number'
                        ? (emby2EpisodesBySeasonNumber.get(seasonNumber)?.has(matchIndex) ?? false)
                        : false;
                    let episodeStatus = 'missing';
                    if (hasLocalFile) {
                        seasonPresent++;
                        episodeStatus = 'present';
                    }
                    else {
                        seasonMissing++;
                        if (existsOnEmby2) {
                            seasonEmby2Only++;
                            episodeStatus = 'emby2';
                        }
                        else {
                            seasonMissingLocalOnly++;
                            episodeStatus = 'missing';
                        }
                    }
                    const episodeDrivePath = job?.targetDrive || recommendedDrivePath || mappedDestination || null;
                    const episodeDriveInfo = await getDriveInfoCached(episodeDrivePath || undefined);
                    episodePayload.push({
                        episodeId,
                        episodeName: episode.Name,
                        episodeIndex: typeof displayIndex === 'number' ? displayIndex : null,
                        matchIndex,
                        seasonId,
                        status: episodeStatus,
                        runtimeTicks: episode.RunTimeTicks || null,
                        emby1Path: episode.Path || null,
                        localFile: hasLocalFile && job ? {
                            path: job.targetPath,
                            drivePath: job.targetDrive || null,
                            driveName: job.targetDriveName || null,
                            size: jobInfo?.size || null,
                            downloadedAt: job.completedAt || job.updatedAt || job.createdAt || null,
                            jobId: job.id
                        } : null,
                        existsOnEmby2,
                        availableOnEmby2: episodeStatus === 'emby2',
                        recommendation: {
                            drivePath: episodeDrivePath,
                            driveName: episodeDriveInfo?.name || job?.targetDriveName || preferredDriveName || null,
                            isMounted: episodeDriveInfo ? episodeDriveInfo.isMounted && episodeDriveInfo.isWritable : false
                        }
                    });
                }
                totalEpisodesEmby1 += episodes.length;
                totalEpisodesPresent += seasonPresent;
                totalEpisodesMissing += seasonMissing;
                totalEpisodesEmby2Only += seasonEmby2Only;
                totalEpisodesMissingLocalOnly += seasonMissingLocalOnly;
                seasonPayload.push({
                    seasonId,
                    seasonNumber,
                    seasonName,
                    totalEpisodes: episodes.length,
                    presentCount: seasonPresent,
                    missingCount: seasonMissing,
                    missingLocalOnlyCount: seasonMissingLocalOnly,
                    emby2OnlyCount: seasonEmby2Only,
                    existsOnEmby2: seasonEmby2Only > 0 && seasonMissingLocalOnly === 0,
                    recommendedDrive: {
                        drivePath: recommendedDrivePath || null,
                        driveName: recommendedDriveInfo?.name || preferredDriveName || null,
                        isMounted: recommendedDriveInfo ? recommendedDriveInfo.isMounted && recommendedDriveInfo.isWritable : false
                    },
                    episodes: episodePayload
                });
            }
            const emby2Locations = Array.from(emby2LocationMap.entries()).map(([directory, info]) => ({
                path: directory,
                episodeCount: info.count,
                seasons: Array.from(info.seasons.values()).sort((a, b) => a - b)
            }));
            res.json({
                seriesId,
                seriesName: resolvedSeriesName,
                libraryId: libraryId || null,
                preferredDrive: {
                    drivePath: preferredDrivePath,
                    driveName: preferredDriveName,
                    isMounted: preferredDriveInfo ? preferredDriveInfo.isMounted && preferredDriveInfo.isWritable : false,
                    info: preferredDriveInfo
                },
                libraryMappings,
                stats: {
                    totalEpisodes: totalEpisodesEmby1,
                    presentEpisodes: totalEpisodesPresent,
                    missingEpisodes: totalEpisodesMissing,
                    missingEpisodesLocalOnly: totalEpisodesMissingLocalOnly,
                    emby2Episodes: totalEpisodesEmby2Only
                },
                seasons: seasonPayload,
                notifications,
                emby2Locations
            });
        }
        catch (error) {
            logger_1.logger.error('Failed to build series storage status', error);
            res.status(500).json({ error: 'Failed to build storage status for series' });
        }
    });
    router.get('/content/season/:seasonId/episodes', authMiddleware, async (req, res) => {
        try {
            const { seasonId } = req.params;
            const episodes = db.getEpisodesForSeason(seasonId);
            res.json(episodes);
        }
        catch (error) {
            logger_1.logger.error('Get episodes error', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });
    router.get('/content/movies', authMiddleware, async (_req, res) => {
        try {
            const movies = db.getMoviesSorted();
            res.json(movies);
        }
        catch (error) {
            logger_1.logger.error('Get movies error', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });
    router.post('/content/series/:seriesId/toggle', authMiddleware, async (req, res) => {
        try {
            const { seriesId } = req.params;
            const { enabled } = req.body;
            await contentSync.toggleSeriesSync(seriesId, enabled);
            res.json({ message: `Series ${enabled ? 'enabled' : 'disabled'} for sync` });
        }
        catch (error) {
            logger_1.logger.error('Toggle series error', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });
    router.post('/content/season/:seasonId/toggle', authMiddleware, async (req, res) => {
        try {
            const { seasonId } = req.params;
            const { enabled } = req.body;
            await contentSync.toggleSeasonSync(seasonId, enabled);
            res.json({ message: `Season ${enabled ? 'enabled' : 'disabled'} for sync` });
        }
        catch (error) {
            logger_1.logger.error('Toggle season error', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });
    router.get('/content', authMiddleware, async (req, res) => {
        try {
            const { search, type, enabled, page = '1', limit = '10' } = req.query;
            const pageNum = parseInt(page, 10);
            const limitNum = Math.min(parseInt(limit, 10), 100); // Max 100 items per page, default 10
            // Get total count first (optimized query)
            let totalItems = 0;
            if (search) {
                // For search, we need to get all matching items to count them
                const searchResults = db.searchContent(search);
                let filteredResults = searchResults;
                if (type) {
                    filteredResults = filteredResults.filter(c => c.type === type);
                }
                if (enabled !== undefined) {
                    const isEnabled = enabled === 'true';
                    filteredResults = filteredResults.filter(c => c.is_enabled === isEnabled);
                }
                totalItems = filteredResults.length;
                const startIndex = (pageNum - 1) * limitNum;
                const endIndex = startIndex + limitNum;
                const paginatedContent = filteredResults.slice(startIndex, endIndex);
                res.json({
                    items: paginatedContent,
                    pagination: {
                        currentPage: pageNum,
                        totalPages: Math.ceil(totalItems / limitNum),
                        totalItems,
                        itemsPerPage: limitNum,
                        hasNext: pageNum < Math.ceil(totalItems / limitNum),
                        hasPrev: pageNum > 1
                    }
                });
            }
            else {
                // For non-search queries, use paginated database query
                const offset = (pageNum - 1) * limitNum;
                // Get paginated content directly from database
                let content = db.getSyncedContentPaginated(limitNum, offset);
                totalItems = db.getSyncedContentCount();
                // Apply filters in memory for this page only
                if (type) {
                    content = content.filter(c => c.type === type);
                }
                if (enabled !== undefined) {
                    const isEnabled = enabled === 'true';
                    content = content.filter(c => c.is_enabled === isEnabled);
                }
                res.json({
                    items: content,
                    pagination: {
                        currentPage: pageNum,
                        totalPages: Math.ceil(totalItems / limitNum),
                        totalItems,
                        itemsPerPage: limitNum,
                        hasNext: pageNum < Math.ceil(totalItems / limitNum),
                        hasPrev: pageNum > 1
                    }
                });
            }
        }
        catch (error) {
            logger_1.logger.error('Get content error', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });
    router.post('/content/:id/toggle', authMiddleware, async (_req, res) => {
        try {
            const { id } = _req.params;
            await contentSync.toggleContentSync(id);
            res.json({ message: 'Content sync status toggled' });
        }
        catch (error) {
            logger_1.logger.error('Toggle content error', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });
    router.delete('/content/:id', authMiddleware, async (_req, res) => {
        try {
            const { id } = _req.params;
            db.deleteContent(id);
            res.json({ message: 'Content deleted' });
        }
        catch (error) {
            logger_1.logger.error('Delete content error', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });
    router.post('/sync/discover', authMiddleware, async (_req, res) => {
        try {
            const { libraryId, force } = _req.body;
            contentSync.discoverContent(libraryId, force).catch(error => {
                logger_1.logger.error('Background discovery error', error);
            });
            res.json({
                message: force
                    ? 'Full content re-discovery started (ignoring existing items)'
                    : 'Content discovery started (skipping existing items)'
            });
        }
        catch (error) {
            logger_1.logger.error('Discover content error', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });
    router.post('/sync/run', authMiddleware, async (_req, res) => {
        try {
            contentSync.syncEnabledContent().catch(error => {
                logger_1.logger.error('Background sync error', error);
            });
            res.json({ message: 'Sync started' });
        }
        catch (error) {
            logger_1.logger.error('Run sync error', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });
    router.get('/sync/jobs', authMiddleware, async (_req, res) => {
        try {
            const jobs = db.getSyncJobs(50);
            res.json(jobs);
        }
        catch (error) {
            logger_1.logger.error('Get sync jobs error', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });
    router.get('/sync/status', authMiddleware, async (_req, res) => {
        try {
            const latestJob = db.getLatestSyncJob();
            const content = db.getAllSyncedContent();
            const enabledCount = content.filter(c => c.is_enabled).length;
            const syncedCount = content.filter(c => c.is_synced).length;
            // Get content by type for better stats
            const contentByType = {};
            content.forEach(item => {
                contentByType[item.type] = (contentByType[item.type] || 0) + 1;
            });
            res.json({
                latestJob,
                stats: {
                    total: content.length,
                    enabled: enabledCount,
                    synced: syncedCount,
                    byType: contentByType
                }
            });
        }
        catch (error) {
            logger_1.logger.error('Get sync status error', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });
    router.get('/proxy/:itemId/stream', async (req, res) => {
        try {
            const { itemId } = req.params;
            const proxyUrl = await contentSync.getProxyUrl(itemId, 'stream');
            if (!proxyUrl) {
                return res.status(404).json({ error: 'Content not available' });
            }
            res.redirect(proxyUrl);
        }
        catch (error) {
            logger_1.logger.error('Stream proxy error', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });
    router.get('/proxy/:itemId/image/:imageType', async (req, res) => {
        try {
            const { itemId, imageType } = req.params;
            const proxyUrl = await contentSync.getProxyUrl(itemId, 'image', imageType);
            if (!proxyUrl) {
                return res.status(404).json({ error: 'Image not available' });
            }
            res.redirect(proxyUrl);
        }
        catch (error) {
            logger_1.logger.error('Image proxy error', error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });
    // Live search endpoints
    const emby1Client = new emby_client_1.EmbyClient(process.env.EMBY1_URL, process.env.EMBY1_API_KEY);
    const emby2Client = new emby_client_1.EmbyClient(process.env.EMBY2_URL, process.env.EMBY2_API_KEY);
    // Smart sync service
    const smartSync = new smart_sync_1.SmartSyncService(process.env.EMBY1_URL, process.env.EMBY1_API_KEY, process.env.EMBY2_URL, process.env.EMBY2_API_KEY, db);
    // Streaming proxy service
    const streamingProxy = new streaming_proxy_1.StreamingProxyService(process.env.EMBY1_URL, process.env.EMBY1_API_KEY, process.env.EMBY2_URL, process.env.EMBY2_API_KEY, db);
    router.get('/emby2/libraries', authMiddleware, async (_req, res) => {
        try {
            // Get libraries from Emby Server 2
            const emby2Client = new emby_client_1.EmbyClient(process.env.EMBY2_URL, process.env.EMBY2_API_KEY);
            const libraries = await emby2Client.getLibraries();
            // Filter to only media libraries (exclude system libraries)
            const mediaLibraries = libraries.filter(lib => ['movies', 'tvshows', 'music', 'mixed', 'musicvideos', 'homevideos', 'boxsets'].includes(lib.CollectionType?.toLowerCase() || ''));
            res.json(mediaLibraries);
        }
        catch (error) {
            logger_1.logger.error('Get Emby2 libraries error', error);
            res.status(500).json({ error: 'Failed to get Emby 2 libraries' });
        }
    });
    router.get('/emby/search', authMiddleware, async (req, res) => {
        try {
            const { query } = req.query;
            if (!query || typeof query !== 'string') {
                return res.status(400).json({ error: 'Search query required' });
            }
            // Search on Emby Server 1
            const searchResults = await emby1Client.searchContent(query);
            logger_1.logger.info(`Search for "${query}" returned ${searchResults.length} results`);
            res.json(searchResults);
        }
        catch (error) {
            logger_1.logger.error('Emby search error', error);
            res.status(500).json({ error: 'Search failed' });
        }
    });
    router.get('/emby/series/:seriesId/seasons', authMiddleware, async (req, res) => {
        try {
            const { seriesId } = req.params;
            // Get seasons for a series from Emby Server 1
            const seasons = await emby1Client.getSeasons(seriesId);
            res.json(seasons);
        }
        catch (error) {
            logger_1.logger.error('Get seasons error', error);
            res.status(500).json({ error: 'Failed to get seasons' });
        }
    });
    router.get('/emby/season/:seasonId/episodes', authMiddleware, async (req, res) => {
        try {
            const { seasonId } = req.params;
            // Get episodes for a season from Emby Server 1
            const episodes = await emby1Client.getEpisodes(seasonId);
            res.json(episodes);
        }
        catch (error) {
            logger_1.logger.error('Get episodes error', error);
            res.status(500).json({ error: 'Failed to get episodes' });
        }
    });
    router.post('/emby2/check-items', authMiddleware, async (req, res) => {
        try {
            const { itemIds, seriesName } = req.body;
            if (!Array.isArray(itemIds)) {
                return res.status(400).json({ error: 'itemIds array required' });
            }
            logger_1.logger.info(`Checking ${itemIds.length} items on Emby 2${seriesName ? ` for series: ${seriesName}` : ''}`);
            const status = {};
            // If we have a series name, first check if the series exists on Emby 2
            let emby2SeriesId = null;
            if (seriesName) {
                try {
                    const emby2Series = await emby2Client.findSeriesByName(seriesName);
                    if (emby2Series) {
                        emby2SeriesId = emby2Series.Id;
                        logger_1.logger.info(`Found series "${seriesName}" on Emby 2 with ID: ${emby2SeriesId}`);
                        // Get all seasons for this series on Emby 2
                        const emby2Seasons = await emby2Client.getSeasons(emby2SeriesId);
                        const emby2SeasonNumbers = emby2Seasons.map(s => s.IndexNumber);
                        logger_1.logger.info(`Emby 2 has seasons: ${emby2SeasonNumbers.join(', ')}`);
                        // Create a mapping of season numbers to existence
                        const seasonMap = new Map(emby2Seasons.map(s => [s.IndexNumber, true]));
                        // For each itemId, we need to get the season info to check against Emby 2
                        // Since direct item fetching fails for search results, get seasons from the series
                        try {
                            // Get all seasons for the series from Emby 1
                            const emby1SeriesResponse = await emby1Client.searchContent(seriesName);
                            const emby1Series = emby1SeriesResponse.find((item) => item.Type === 'Series' && item.Name.toLowerCase() === seriesName.toLowerCase());
                            if (emby1Series) {
                                const emby1Seasons = await emby1Client.getSeasons(emby1Series.Id);
                                // Map Emby 1 season IDs to their season numbers
                                const emby1SeasonMap = new Map(emby1Seasons.map((s) => [s.Id, s.IndexNumber]));
                                // Check each item
                                for (const itemId of itemIds) {
                                    const seasonNumber = emby1SeasonMap.get(itemId);
                                    if (seasonNumber !== undefined) {
                                        // This is a season, check if it exists on Emby 2
                                        status[itemId] = seasonMap.has(seasonNumber) || false;
                                        logger_1.logger.info(`Season ${seasonNumber} (${itemId}): ${status[itemId] ? 'exists' : 'missing'} on Emby 2`);
                                    }
                                    else {
                                        // Not a season or not found, assume doesn't exist
                                        status[itemId] = false;
                                        logger_1.logger.warn(`Item ${itemId} not found in series seasons`);
                                    }
                                }
                            }
                            else {
                                // Series not found on Emby 1
                                for (const itemId of itemIds) {
                                    status[itemId] = false;
                                }
                            }
                        }
                        catch (error) {
                            logger_1.logger.error(`Failed to check seasons for series ${seriesName}:`, error);
                            for (const itemId of itemIds) {
                                status[itemId] = false;
                            }
                        }
                    }
                    else {
                        logger_1.logger.info(`Series "${seriesName}" not found on Emby 2`);
                        // Series doesn't exist, so no items exist
                        for (const itemId of itemIds) {
                            status[itemId] = false;
                        }
                    }
                }
                catch (error) {
                    logger_1.logger.error(`Failed to check series "${seriesName}" on Emby 2:`, error);
                    // On error, assume items don't exist
                    for (const itemId of itemIds) {
                        status[itemId] = false;
                    }
                }
            }
            else {
                // No series name provided, check items individually
                for (const itemId of itemIds) {
                    try {
                        const exists = await emby2Client.itemExists(itemId);
                        status[itemId] = exists;
                    }
                    catch (error) {
                        logger_1.logger.warn(`Failed to check item ${itemId}:`, error);
                        status[itemId] = false;
                    }
                }
            }
            res.json(status);
        }
        catch (error) {
            logger_1.logger.error('Emby 2 check error', error);
            res.status(500).json({ error: 'Failed to check items' });
        }
    });
    router.post('/emby/series/check-seasons', authMiddleware, async (req, res) => {
        try {
            const { seriesName, seasons } = req.body;
            if (!seriesName || !Array.isArray(seasons)) {
                return res.status(400).json({ error: 'seriesName and seasons array required' });
            }
            // Find the series on Emby 2
            const emby2Series = await emby2Client.findSeriesByName(seriesName);
            if (!emby2Series) {
                // Series doesn't exist on Emby 2, so no seasons exist
                const seasonStatus = seasons.map(season => ({
                    seasonId: season.Id,
                    seasonName: season.Name,
                    indexNumber: season.IndexNumber,
                    existsOnEmby2: false,
                    emby2SeasonId: null
                }));
                return res.json({ seasonStatus });
            }
            // Get seasons from Emby 2
            const emby2Seasons = await emby2Client.getSeasons(emby2Series.Id);
            // Check which seasons exist on Emby 2
            const seasonStatus = seasons.map(season => {
                const emby2Season = emby2Seasons.find(s => s.IndexNumber === season.IndexNumber);
                return {
                    seasonId: season.Id,
                    seasonName: season.Name,
                    indexNumber: season.IndexNumber,
                    existsOnEmby2: !!emby2Season,
                    emby2SeasonId: emby2Season?.Id || null
                };
            });
            res.json({ seasonStatus });
        }
        catch (error) {
            logger_1.logger.error('Check seasons error', error);
            res.status(500).json({ error: 'Failed to check seasons status' });
        }
    });
    // Check if movies exist on Emby 2
    router.post('/emby/movies/check-duplicates', authMiddleware, async (req, res) => {
        try {
            const { movies } = req.body;
            if (!Array.isArray(movies)) {
                return res.status(400).json({ error: 'movies array required' });
            }
            // Check each movie on Emby 2
            const movieStatus = await Promise.all(movies.map(async (movie) => {
                const emby2Movie = await emby2Client.findMovieByName(movie.Name);
                return {
                    movieId: movie.Id,
                    movieName: movie.Name,
                    existsOnEmby2: !!emby2Movie,
                    emby2MovieId: emby2Movie?.Id || null
                };
            }));
            res.json({ movieStatus });
        }
        catch (error) {
            logger_1.logger.error('Check movies error', error);
            res.status(500).json({ error: 'Failed to check movies status' });
        }
    });
    router.post('/sync/add-item', authMiddleware, async (req, res) => {
        try {
            const { emby1_item_id, name, type, metadata, target_library_id, target_library_name } = req.body;
            // Add item to sync list with target library info
            const metadataObj = JSON.parse(metadata || '{}');
            metadataObj.targetLibraryId = target_library_id;
            metadataObj.targetLibraryName = target_library_name;
            db.upsertSyncedContent({
                emby1_item_id,
                name,
                type,
                metadata: JSON.stringify(metadataObj),
                library_id: target_library_id, // Store target library
                is_enabled: true,
                is_synced: false
            });
            res.json({ message: 'Item added to sync list' });
        }
        catch (error) {
            logger_1.logger.error('Add sync item error', error);
            res.status(500).json({ error: 'Failed to add item' });
        }
    });
    router.delete('/sync/remove-item/:itemId', authMiddleware, async (req, res) => {
        try {
            const { itemId } = req.params;
            // Remove item from sync list
            const content = db.getSyncedContentByEmby1Id(itemId);
            if (content) {
                db.deleteContent(content.id);
            }
            res.json({ message: 'Item removed from sync list' });
        }
        catch (error) {
            logger_1.logger.error('Remove sync item error', error);
            res.status(500).json({ error: 'Failed to remove item' });
        }
    });
    router.get('/sync/synced-items', authMiddleware, async (_req, res) => {
        try {
            // Get minimal list of synced items
            const items = db.getAllSyncedContent();
            res.json(items);
        }
        catch (error) {
            logger_1.logger.error('Get synced items error', error);
            res.status(500).json({ error: 'Failed to get synced items' });
        }
    });
    // Smart sync endpoints
    router.post('/sync/check-conflicts', authMiddleware, async (req, res) => {
        try {
            const { itemIds } = req.body;
            if (!Array.isArray(itemIds)) {
                return res.status(400).json({ error: 'itemIds must be an array' });
            }
            // Create a sync plan that checks for duplicates
            const syncPlan = await smartSync.createSyncPlan(itemIds);
            res.json(syncPlan);
        }
        catch (error) {
            logger_1.logger.error('Check conflicts error', error);
            res.status(500).json({ error: 'Failed to check conflicts' });
        }
    });
    router.post('/sync/execute-plan', authMiddleware, async (req, res) => {
        try {
            const { plan, targetDrive } = req.body;
            // Execute the sync plan with optional target drive
            await smartSync.executeSyncPlan(plan, targetDrive);
            res.json({ message: 'Sync plan executed successfully' });
        }
        catch (error) {
            logger_1.logger.error('Execute sync plan error', error);
            res.status(500).json({ error: 'Failed to execute sync plan' });
        }
    });
    // Proxy endpoints for streaming content from Emby 1
    router.get('/proxy/stream/:itemId', async (req, res) => {
        const { itemId } = req.params;
        await streamingProxy.proxyVideoStream(req, res, itemId);
    });
    router.head('/proxy/stream/:itemId', async (req, res) => {
        const { itemId } = req.params;
        await streamingProxy.proxyVideoStream(req, res, itemId);
    });
    router.get('/proxy/image/:itemId/:imageType', async (req, res) => {
        const { itemId, imageType } = req.params;
        await streamingProxy.proxyImage(req, res, itemId, imageType);
    });
    router.get('/proxy/subtitles/:itemId/:index', async (req, res) => {
        const { itemId, index } = req.params;
        await streamingProxy.proxySubtitles(req, res, itemId, index);
    });
    router.get('/proxy/playbackinfo/:itemId', authMiddleware, async (req, res) => {
        try {
            const { itemId } = req.params;
            const playbackInfo = await streamingProxy.getPlaybackInfo(itemId);
            res.json(playbackInfo);
        }
        catch (error) {
            logger_1.logger.error('Playback info error', error);
            res.status(500).json({ error: 'Failed to get playback info' });
        }
    });
    router.get('/proxy/metadata/:itemId', async (req, res) => {
        try {
            const { itemId } = req.params;
            // Get metadata from Emby 1
            const metadata = await smartSync.getProxyMetadata(itemId);
            res.json(metadata);
        }
        catch (error) {
            logger_1.logger.error('Metadata proxy error', error);
            res.status(500).json({ error: 'Failed to proxy metadata' });
        }
    });
    // Check if a series exists on Emby 2 and get season availability
    router.get('/emby/check-series/:seriesName', authMiddleware, async (req, res) => {
        try {
            const { seriesName } = req.params;
            const emby2 = new emby_client_1.EmbyClient(process.env.EMBY2_URL, process.env.EMBY2_API_KEY);
            // Search for the series on Emby 2
            const emby2Results = await emby2.searchContent(decodeURIComponent(seriesName));
            const series = emby2Results.find((item) => item.Type === 'Series' &&
                item.Name.toLowerCase() === decodeURIComponent(seriesName).toLowerCase());
            if (!series) {
                return res.json({ exists: false, seasons: [] });
            }
            // Get seasons for this series on Emby 2
            const seasons = await emby2.getSeasons(series.Id);
            const seasonNumbers = seasons.map((s) => s.IndexNumber).filter((n) => n !== undefined);
            res.json({
                exists: true,
                seriesId: series.Id,
                seriesName: series.Name,
                seasons: seasonNumbers,
                totalSeasons: seasons.length
            });
        }
        catch (error) {
            logger_1.logger.error('Check series error', error);
            res.status(500).json({ error: 'Failed to check series on Emby 2' });
        }
    });
    // Check specific seasons for a series
    router.post('/emby/check-seasons', authMiddleware, async (req, res) => {
        try {
            const { seriesName, seasonIds } = req.body;
            if (!seriesName || !Array.isArray(seasonIds)) {
                return res.status(400).json({ error: 'seriesName and seasonIds array required' });
            }
            const emby1 = new emby_client_1.EmbyClient(process.env.EMBY1_URL, process.env.EMBY1_API_KEY);
            const emby2 = new emby_client_1.EmbyClient(process.env.EMBY2_URL, process.env.EMBY2_API_KEY);
            // Get season details from Emby 1 to know what we're checking
            const seasonDetails = await Promise.all(seasonIds.map(async (seasonId) => {
                try {
                    const season = await emby1.getItem(seasonId);
                    return { seasonId, seasonNumber: season.IndexNumber, seriesName: season.SeriesName };
                }
                catch (error) {
                    return null;
                }
            }));
            // Search for the series on Emby 2
            const emby2Results = await emby2.searchContent(seriesName);
            const series = emby2Results.find((item) => item.Type === 'Series' &&
                item.Name.toLowerCase() === seriesName.toLowerCase());
            if (!series) {
                // Series doesn't exist on Emby 2, all seasons are available
                return res.json({
                    seriesExists: false,
                    conflicts: {}
                });
            }
            // Get existing seasons on Emby 2
            const emby2Seasons = await emby2.getSeasons(series.Id);
            const existingSeasonNumbers = new Set(emby2Seasons.map((s) => s.IndexNumber).filter((n) => n !== undefined));
            // Check each season for conflicts
            const conflicts = {};
            for (const detail of seasonDetails) {
                if (detail && detail.seasonNumber !== undefined) {
                    conflicts[detail.seasonId] = existingSeasonNumbers.has(detail.seasonNumber);
                }
            }
            res.json({
                seriesExists: true,
                seriesId: series.Id,
                conflicts
            });
        }
        catch (error) {
            logger_1.logger.error('Check seasons error', error);
            res.status(500).json({ error: 'Failed to check seasons' });
        }
    });
    // Download management endpoints
    router.get('/downloads/stats', authMiddleware, async (_req, res) => {
        try {
            const stats = smartSync.getDownloadStats();
            res.json(stats);
        }
        catch (error) {
            logger_1.logger.error('Failed to get download stats', error);
            res.status(500).json({ error: 'Failed to get download statistics' });
        }
    });
    router.get('/downloads/history', authMiddleware, async (req, res) => {
        try {
            const rawLimit = req.query.limit || '10';
            const rawPage = req.query.page || '1';
            const isAll = rawLimit.toLowerCase() === 'all';
            let limit = isAll ? 0 : parseInt(rawLimit, 10);
            if (!isAll && (Number.isNaN(limit) || limit <= 0)) {
                limit = 10;
            }
            let page = parseInt(rawPage, 10);
            if (Number.isNaN(page) || page <= 0) {
                page = 1;
            }
            const offset = limit > 0 ? (page - 1) * limit : 0;
            const { items, total } = smartSync.downloadManager.getJobHistoryPaginated(limit, offset);
            const totalPages = limit > 0 ? Math.max(1, Math.ceil(total / limit)) : 1;
            const currentPage = limit > 0 ? Math.min(page, totalPages) : 1;
            res.json({
                items,
                pagination: {
                    currentPage,
                    totalPages,
                    totalItems: total,
                    itemsPerPage: limit > 0 ? limit : total,
                    hasNext: limit > 0 ? currentPage < totalPages : false,
                    hasPrev: limit > 0 ? currentPage > 1 : false
                }
            });
        }
        catch (error) {
            logger_1.logger.error('Failed to get download history', error);
            res.status(500).json({ error: 'Failed to get download history' });
        }
    });
    router.get('/downloads/active', authMiddleware, async (_req, res) => {
        try {
            logger_1.logger.debug('=== GETTING ACTIVE DOWNLOADS ===');
            const activeDownloads = smartSync.getActiveDownloads();
            logger_1.logger.debug(`Retrieved ${activeDownloads.length} active downloads:`);
            activeDownloads.forEach((download, index) => {
                logger_1.logger.debug(`Download ${index + 1}:`);
                logger_1.logger.debug(`  ID: ${download.id}`);
                logger_1.logger.debug(`  Item: ${download.itemName}`);
                logger_1.logger.debug(`  Status: ${download.status}`);
                logger_1.logger.debug(`  Progress: ${download.progress}%`);
                logger_1.logger.debug(`  Speed: ${download.speed || 'N/A'}`);
                logger_1.logger.debug(`  Downloaded bytes: ${download.downloadedBytes}`);
                logger_1.logger.debug(`  File size: ${download.fileSize || 'N/A'}`);
            });
            logger_1.logger.debug(`Sending active downloads response to frontend`);
            res.json(activeDownloads);
        }
        catch (error) {
            logger_1.logger.error('Failed to get active downloads', error);
            res.status(500).json({ error: 'Failed to get active downloads' });
        }
    });
    router.post('/downloads/:jobId/cancel', authMiddleware, async (req, res) => {
        try {
            const { jobId } = req.params;
            await smartSync.cancelDownload(jobId);
            res.json({ success: true, message: `Download ${jobId} cancelled` });
        }
        catch (error) {
            logger_1.logger.error('Failed to cancel download', error);
            res.status(500).json({ error: 'Failed to cancel download' });
        }
    });
    router.post('/downloads/retry-failed', authMiddleware, async (_req, res) => {
        try {
            await smartSync.retryFailedDownloads();
            res.json({ success: true, message: 'Failed downloads queued for retry' });
        }
        catch (error) {
            logger_1.logger.error('Failed to retry downloads', error);
            res.status(500).json({ error: 'Failed to retry downloads' });
        }
    });
    router.post('/downloads/retry/:jobId', authMiddleware, async (req, res) => {
        try {
            const { jobId } = req.params;
            await smartSync.retrySingleDownload(jobId);
            res.json({ success: true, message: 'Download queued for retry' });
        }
        catch (error) {
            logger_1.logger.error('Failed to retry single download', error);
            res.status(500).json({ error: 'Failed to retry download' });
        }
    });
    // Drive management endpoints
    router.get('/drives', authMiddleware, async (_req, res) => {
        try {
            const driveManager = smartSync.downloadManager.getDriveManager();
            const drives = await driveManager.getAllDrives();
            res.json(drives);
        }
        catch (error) {
            logger_1.logger.error('Failed to get drives', error);
            res.status(500).json({ error: 'Failed to get drives' });
        }
    });
    router.get('/drives/custom', authMiddleware, async (_req, res) => {
        try {
            const customDrives = db.getCustomDrives();
            res.json(customDrives);
        }
        catch (error) {
            logger_1.logger.error('Failed to list drives', error);
            res.status(500).json({ error: 'Failed to list custom drives' });
        }
    });
    router.post('/drives/custom', authMiddleware, async (req, res) => {
        try {
            const { name, path: drivePath, type = 'custom' } = req.body;
            if (!name || !drivePath) {
                return res.status(400).json({ error: 'Drive name and path are required' });
            }
            const allowedTypes = ['network', 'gdrive', 'local', 'custom'];
            const normalizedType = allowedTypes.includes(String(type).toLowerCase())
                ? String(type).toLowerCase()
                : 'custom';
            const trimmedName = name.trim();
            const trimmedPath = drivePath.trim();
            if (!trimmedName || !trimmedPath) {
                return res.status(400).json({ error: 'Drive name and path cannot be empty' });
            }
            const customDrive = db.createCustomDrive(trimmedName, trimmedPath, normalizedType);
            const driveManager = smartSync.downloadManager.getDriveManager();
            const driveInfo = await driveManager.getDriveInfo(customDrive.path);
            res.json({
                drive: customDrive,
                info: driveInfo
            });
        }
        catch (error) {
            if (error && error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
                return res.status(409).json({ error: 'A drive with this path already exists' });
            }
            logger_1.logger.error('Failed to add custom drive', error);
            res.status(500).json({ error: 'Failed to add custom drive', details: error.message });
        }
    });
    router.delete('/drives/custom/:id', authMiddleware, async (req, res) => {
        try {
            const driveId = parseInt(req.params.id, 10);
            if (Number.isNaN(driveId)) {
                return res.status(400).json({ error: 'Invalid drive id' });
            }
            const drive = db.getCustomDriveById(driveId);
            if (!drive) {
                return res.status(404).json({ error: 'Drive not found' });
            }
            const deleted = db.deleteCustomDrive(driveId);
            if (!deleted) {
                return res.status(500).json({ error: 'Failed to delete drive' });
            }
            const LibraryDriveMapper = require('../services/library-drive-mapper').LibraryDriveMapper;
            const mapper = new LibraryDriveMapper(db, smartSync.downloadManager.getDriveManager());
            const deactivatedMappings = mapper.deactivateMappingsForDrive(drive.path);
            const removeDir = req.query.removeDirectory === 'true';
            let directoryRemoved = false;
            if (removeDir) {
                const driveManager = smartSync.downloadManager.getDriveManager();
                directoryRemoved = await driveManager.removeDirectory(drive.path);
                logger_1.logger.info(`Custom drive directory removal for ${drive.path}: ${directoryRemoved ? 'success' : 'failed'}`);
            }
            res.json({ success: true, driveId, deactivatedMappings, directoryRemoved });
        }
        catch (error) {
            logger_1.logger.error('Failed to delete custom drive', error);
            res.status(500).json({ error: 'Failed to delete custom drive' });
        }
    });
    router.post('/drives/unmount', authMiddleware, async (req, res) => {
        const { path: drivePath } = req.body;
        if (!drivePath) {
            return res.status(400).json({ error: 'Drive path is required' });
        }
        try {
            logger_1.logger.info(`[Drive API] Unmount request for ${drivePath}`);
            const driveManager = smartSync.downloadManager.getDriveManager();
            const success = await driveManager.unmountDrive(drivePath);
            if (!success) {
                logger_1.logger.warn(`[Drive API] Unmount failed for ${drivePath}`);
                return res.status(500).json({ error: 'Failed to unmount drive' });
            }
            logger_1.logger.info(`[Drive API] Unmounted ${drivePath}`);
            res.json({ success: true });
        }
        catch (error) {
            logger_1.logger.error('Drive unmount error', error);
            res.status(500).json({ error: 'Failed to unmount drive', details: error.message });
        }
    });
    router.post('/drives/mount', authMiddleware, async (req, res) => {
        const { command } = req.body;
        if (!command) {
            return res.status(400).json({ error: 'Mount command is required' });
        }
        try {
            const driveManager = smartSync.downloadManager.getDriveManager();
            const result = await driveManager.mountWithCommand(command);
            if (!result.success) {
                logger_1.logger.warn(`[Drive API] Mount command failed: ${result.stderr}`);
                return res.status(500).json({ error: 'Mount command failed', stdout: result.stdout, stderr: result.stderr });
            }
            logger_1.logger.info('[Drive API] Mount command executed successfully');
            res.json({ success: true, stdout: result.stdout, stderr: result.stderr });
        }
        catch (error) {
            logger_1.logger.error('Mount command execution failed', error);
            res.status(500).json({ error: 'Mount command execution failed', details: error.message });
        }
    });
    router.get('/drives/check-show/:showName', authMiddleware, async (req, res) => {
        try {
            const { showName } = req.params;
            const driveManager = smartSync.downloadManager.getDriveManager();
            const existing = await driveManager.findExistingShowDirectory(decodeURIComponent(showName));
            res.json({ exists: !!existing, ...existing });
        }
        catch (error) {
            logger_1.logger.error('Failed to check show directory', error);
            res.status(500).json({ error: 'Failed to check show directory' });
        }
    });
    router.post('/drives/mount-gdrive', authMiddleware, async (_req, res) => {
        try {
            const driveManager = smartSync.downloadManager.getDriveManager();
            const success = await driveManager.mountGoogleDrive();
            res.json({ success });
        }
        catch (error) {
            logger_1.logger.error('Failed to mount Google Drive', error);
            res.status(500).json({ error: 'Failed to mount Google Drive' });
        }
    });
    // Google Drive authentication endpoints
    router.post('/drives/gdrive/setup-service-account', authMiddleware, async (req, res) => {
        try {
            const { serviceAccountPath } = req.body;
            const driveManager = smartSync.downloadManager.getDriveManager();
            const success = await driveManager.setupGoogleDriveWithServiceAccount(serviceAccountPath);
            res.json({ success });
        }
        catch (error) {
            logger_1.logger.error('Failed to setup Google Drive with service account', error);
            res.status(500).json({ error: 'Failed to setup Google Drive' });
        }
    });
    router.post('/drives/gdrive/setup-oauth', authMiddleware, async (req, res) => {
        try {
            const { email } = req.body;
            const driveManager = smartSync.downloadManager.getDriveManager();
            const result = await driveManager.setupGoogleDriveOAuth(email);
            res.json(result);
        }
        catch (error) {
            logger_1.logger.error('Failed to setup Google Drive OAuth', error);
            res.status(500).json({ error: 'Failed to setup OAuth' });
        }
    });
    router.post('/drives/gdrive/complete-auth', authMiddleware, async (req, res) => {
        try {
            const { authCode } = req.body;
            const driveManager = smartSync.downloadManager.getDriveManager();
            const success = await driveManager.completeGoogleDriveAuth(authCode);
            res.json({ success });
        }
        catch (error) {
            logger_1.logger.error('Failed to complete Google Drive auth', error);
            res.status(500).json({ error: 'Failed to complete authentication' });
        }
    });
    router.post('/drives/gdrive/setup-token', authMiddleware, async (req, res) => {
        try {
            const { token, clientId, clientSecret } = req.body;
            const driveManager = smartSync.downloadManager.getDriveManager();
            const success = await driveManager.setupGoogleDriveWithToken(token, clientId, clientSecret);
            res.json({ success });
        }
        catch (error) {
            logger_1.logger.error('Failed to setup Google Drive with token', error);
            res.status(500).json({ error: 'Failed to setup with token' });
        }
    });
    router.post('/drives/gdrive/mount', authMiddleware, async (_req, res) => {
        try {
            const driveManager = smartSync.downloadManager.getDriveManager();
            const success = await driveManager.mountGoogleDriveWithAuth();
            res.json({ success });
        }
        catch (error) {
            logger_1.logger.error('Failed to mount Google Drive', error);
            res.status(500).json({ error: 'Failed to mount Google Drive' });
        }
    });
    router.get('/drives/gdrive/instructions', authMiddleware, async (_req, res) => {
        try {
            const driveManager = smartSync.downloadManager.getDriveManager();
            const instructions = driveManager.getGoogleDriveInstructions();
            res.json({ instructions });
        }
        catch (error) {
            logger_1.logger.error('Failed to get instructions', error);
            res.status(500).json({ error: 'Failed to get instructions' });
        }
    });
    // Simplified Google Drive mounting endpoints
    router.post('/drives/simple/start-auth', authMiddleware, async (req, res) => {
        try {
            const { driveName } = req.body;
            logger_1.logger.info(`Starting Google Drive auth for drive: ${driveName}`);
            if (!driveName) {
                logger_1.logger.warn('Drive name not provided in request');
                return res.status(400).json({ error: 'Drive name is required' });
            }
            const SimpleGoogleDriveMount = require('../services/simple-gdrive-mount').SimpleGoogleDriveMount;
            const driveMount = new SimpleGoogleDriveMount();
            logger_1.logger.info(`Initiating authentication process for drive: ${driveName}`);
            const session = await driveMount.startAuthentication(driveName);
            logger_1.logger.info(`Authentication session created successfully: ${session.sessionId}`);
            res.json({
                success: true,
                sessionId: session.sessionId,
                authUrl: session.authUrl,
                message: 'Please visit the URL to sign in with your Google account'
            });
        }
        catch (error) {
            const err = error;
            logger_1.logger.error(`Failed to start Google Drive authentication: ${err.message}`, {
                error: err.stack,
                driveName: req.body.driveName
            });
            res.status(500).json({
                error: 'Failed to start authentication',
                details: err.message
            });
        }
    });
    router.post('/drives/simple/complete-auth', authMiddleware, async (req, res) => {
        try {
            const { sessionId, authCode } = req.body;
            logger_1.logger.info(`Complete auth request - Session: ${sessionId}, Token length: ${authCode?.length || 0}`);
            if (!sessionId || !authCode) {
                logger_1.logger.error('Missing required fields:', { sessionId: !!sessionId, authCode: !!authCode });
                return res.status(400).json({ error: 'Session ID and auth token are required' });
            }
            const SimpleGoogleDriveMount = require('../services/simple-gdrive-mount').SimpleGoogleDriveMount;
            const driveMount = new SimpleGoogleDriveMount();
            const result = await driveMount.completeAuthentication(sessionId, authCode);
            logger_1.logger.info(`Authentication result: ${result.success ? 'success' : 'failed'}`);
            res.json({ success: result.success, remoteName: result.remoteName });
        }
        catch (error) {
            const err = error;
            logger_1.logger.error('Failed to complete Google Drive authentication:', {
                message: err.message,
                stack: err.stack,
                sessionId: req.body.sessionId
            });
            res.status(500).json({
                error: err.message || 'Failed to complete authentication',
                details: 'Check server logs for more information'
            });
        }
    });
    router.post('/drives/simple/mount', authMiddleware, async (req, res) => {
        try {
            const { driveName, mountPath, driveFolder } = req.body;
            if (!driveName || !mountPath) {
                return res.status(400).json({ error: 'Drive name and mount path are required' });
            }
            const SimpleGoogleDriveMount = require('../services/simple-gdrive-mount').SimpleGoogleDriveMount;
            const driveMount = new SimpleGoogleDriveMount();
            const success = await driveMount.mountDrive({
                driveName,
                mountPath,
                driveFolder
            });
            res.json({ success });
        }
        catch (error) {
            logger_1.logger.error('Failed to mount Google Drive', error);
            res.status(500).json({ error: error.message || 'Failed to mount drive' });
        }
    });
    router.post('/drives/simple/unmount', authMiddleware, async (req, res) => {
        try {
            const { mountPath } = req.body;
            if (!mountPath) {
                return res.status(400).json({ error: 'Mount path is required' });
            }
            const SimpleGoogleDriveMount = require('../services/simple-gdrive-mount').SimpleGoogleDriveMount;
            const driveMount = new SimpleGoogleDriveMount();
            const success = await driveMount.unmountDrive(mountPath);
            res.json({ success });
        }
        catch (error) {
            logger_1.logger.error('Failed to unmount Google Drive', error);
            res.status(500).json({ error: 'Failed to unmount drive' });
        }
    });
    router.get('/drives/simple/list', authMiddleware, async (_req, res) => {
        try {
            const SimpleGoogleDriveMount = require('../services/simple-gdrive-mount').SimpleGoogleDriveMount;
            const driveMount = new SimpleGoogleDriveMount();
            const configured = await driveMount.listConfiguredDrives();
            const mounted = driveMount.getMountedDrives();
            res.json({ configured, mounted });
        }
        catch (error) {
            logger_1.logger.error('Failed to list drives', error);
            res.status(500).json({ error: 'Failed to list drives' });
        }
    });
    router.post('/drives/simple/quick-setup', authMiddleware, async (req, res) => {
        try {
            const { driveName } = req.body;
            if (!driveName) {
                return res.status(400).json({ error: 'Drive name is required' });
            }
            const SimpleGoogleDriveMount = require('../services/simple-gdrive-mount').SimpleGoogleDriveMount;
            const driveMount = new SimpleGoogleDriveMount();
            const authUrl = await driveMount.getQuickSetupUrl(driveName);
            res.json({
                success: true,
                authUrl,
                message: 'Visit the URL to sign in. No complex app registration needed!'
            });
        }
        catch (error) {
            logger_1.logger.error('Failed to get quick setup URL', error);
            res.status(500).json({ error: 'Failed to get setup URL' });
        }
    });
    router.delete('/drives/simple/delete/:driveName', authMiddleware, async (req, res) => {
        try {
            const { driveName } = req.params;
            if (!driveName) {
                return res.status(400).json({ error: 'Drive name is required' });
            }
            logger_1.logger.info(`Deleting drive configuration: ${driveName}`);
            const SimpleGoogleDriveMount = require('../services/simple-gdrive-mount').SimpleGoogleDriveMount;
            const driveMount = new SimpleGoogleDriveMount();
            const success = await driveMount.deleteDrive(driveName);
            if (success) {
                logger_1.logger.info(`Successfully deleted drive: ${driveName}`);
                res.json({ success: true, message: `Drive ${driveName} has been deleted` });
            }
            else {
                logger_1.logger.error(`Failed to delete drive: ${driveName}`);
                res.status(500).json({ error: 'Failed to delete drive configuration' });
            }
        }
        catch (error) {
            const err = error;
            logger_1.logger.error(`Error deleting drive ${req.params.driveName}: ${err.message}`, err);
            res.status(500).json({
                error: 'Failed to delete drive',
                details: err.message
            });
        }
    });
    // Error logging and verification endpoints
    router.get('/downloads/errors', authMiddleware, async (req, res) => {
        try {
            const { jobId, limit = '100' } = req.query;
            const errorLogs = smartSync.downloadManager.getErrorLogs(parseInt(limit), jobId);
            res.json(errorLogs);
        }
        catch (error) {
            logger_1.logger.error('Failed to get error logs', error);
            res.status(500).json({ error: 'Failed to get error logs' });
        }
    });
    router.get('/downloads/error-summary', authMiddleware, async (_req, res) => {
        try {
            const summary = smartSync.downloadManager.getErrorSummary();
            res.json(summary);
        }
        catch (error) {
            logger_1.logger.error('Failed to get error summary', error);
            res.status(500).json({ error: 'Failed to get error summary' });
        }
    });
    router.post('/downloads/verify/:jobId', authMiddleware, async (req, res) => {
        try {
            const { jobId } = req.params;
            const verification = await smartSync.downloadManager.verifyDownload(jobId);
            res.json(verification);
        }
        catch (error) {
            logger_1.logger.error('Failed to verify download', error);
            res.status(500).json({ error: 'Failed to verify download' });
        }
    });
    router.post('/downloads/verify-all', authMiddleware, async (_req, res) => {
        try {
            const results = await smartSync.downloadManager.verifyAllDownloads();
            res.json(results);
        }
        catch (error) {
            logger_1.logger.error('Failed to verify all downloads', error);
            res.status(500).json({ error: 'Failed to verify downloads' });
        }
    });
    // Library-Drive Mapping endpoints
    router.get('/library-drive/libraries', authMiddleware, async (_req, res) => {
        try {
            const LibraryDriveMapper = require('../services/library-drive-mapper').LibraryDriveMapper;
            const mapper = new LibraryDriveMapper(db, smartSync.downloadManager.getDriveManager(), emby2Client);
            const libraries = await mapper.getEmby2Libraries();
            res.json(libraries);
        }
        catch (error) {
            logger_1.logger.error('Failed to get Emby 2 libraries', error);
            res.status(500).json({ error: 'Failed to get libraries' });
        }
    });
    router.get('/library-drive/mappings', authMiddleware, async (_req, res) => {
        try {
            const LibraryDriveMapper = require('../services/library-drive-mapper').LibraryDriveMapper;
            const mapper = new LibraryDriveMapper(db, smartSync.downloadManager.getDriveManager());
            const mappings = mapper.getAllMappings();
            res.json(mappings);
        }
        catch (error) {
            logger_1.logger.error('Failed to get library-drive mappings', error);
            res.status(500).json({ error: 'Failed to get mappings' });
        }
    });
    router.post('/library-drive/mapping', authMiddleware, async (req, res) => {
        try {
            const LibraryDriveMapper = require('../services/library-drive-mapper').LibraryDriveMapper;
            const mapper = new LibraryDriveMapper(db, smartSync.downloadManager.getDriveManager());
            const mapping = mapper.createMapping(req.body);
            res.json(mapping);
        }
        catch (error) {
            logger_1.logger.error('Failed to create library-drive mapping', error);
            res.status(500).json({ error: 'Failed to create mapping' });
        }
    });
    router.delete('/library-drive/mapping/:id', authMiddleware, async (req, res) => {
        try {
            const LibraryDriveMapper = require('../services/library-drive-mapper').LibraryDriveMapper;
            const mapper = new LibraryDriveMapper(db, smartSync.downloadManager.getDriveManager());
            const success = mapper.deleteMapping(parseInt(req.params.id));
            res.json({ success });
        }
        catch (error) {
            logger_1.logger.error('Failed to delete library-drive mapping', error);
            res.status(500).json({ error: 'Failed to delete mapping' });
        }
    });
    router.put('/library-drive/mapping/:id/toggle', authMiddleware, async (req, res) => {
        try {
            const LibraryDriveMapper = require('../services/library-drive-mapper').LibraryDriveMapper;
            const mapper = new LibraryDriveMapper(db, smartSync.downloadManager.getDriveManager());
            const success = mapper.toggleMappingStatus(parseInt(req.params.id));
            res.json({ success });
        }
        catch (error) {
            logger_1.logger.error('Failed to toggle library-drive mapping', error);
            res.status(500).json({ error: 'Failed to toggle mapping' });
        }
    });
    router.get('/library-drive/statistics', authMiddleware, async (_req, res) => {
        try {
            const LibraryDriveMapper = require('../services/library-drive-mapper').LibraryDriveMapper;
            const mapper = new LibraryDriveMapper(db, smartSync.downloadManager.getDriveManager());
            const stats = await mapper.getDriveStatistics();
            res.json(stats);
        }
        catch (error) {
            logger_1.logger.error('Failed to get drive statistics', error);
            res.status(500).json({ error: 'Failed to get statistics' });
        }
    });
    router.get('/library-drive/browse', authMiddleware, async (req, res) => {
        try {
            const drivePath = req.query.drivePath;
            const relativePath = req.query.relativePath;
            if (!drivePath || typeof drivePath !== 'string') {
                return res.status(400).json({ error: 'drivePath query parameter is required' });
            }
            const driveManager = smartSync.downloadManager.getDriveManager();
            const listing = await driveManager.listDirectories(drivePath, typeof relativePath === 'string' ? relativePath : '');
            res.json(listing);
        }
        catch (error) {
            logger_1.logger.error('Failed to browse drive directories', error);
            res.status(500).json({ error: 'Failed to browse directories', details: error.message });
        }
    });
    router.post('/library-drive/auto-assign', authMiddleware, async (_req, res) => {
        try {
            const LibraryDriveMapper = require('../services/library-drive-mapper').LibraryDriveMapper;
            const mapper = new LibraryDriveMapper(db, smartSync.downloadManager.getDriveManager(), emby2Client);
            await mapper.autoAssignLibraries();
            const mappings = mapper.getAllMappings();
            res.json({ success: true, mappings });
        }
        catch (error) {
            logger_1.logger.error('Failed to auto-assign libraries', error);
            res.status(500).json({ error: 'Failed to auto-assign libraries' });
        }
    });
    router.get('/library-drive/best-drive/:libraryId', authMiddleware, async (req, res) => {
        try {
            const LibraryDriveMapper = require('../services/library-drive-mapper').LibraryDriveMapper;
            const mapper = new LibraryDriveMapper(db, smartSync.downloadManager.getDriveManager());
            const drive = await mapper.getBestDriveForLibrary(req.params.libraryId);
            res.json({ drive });
        }
        catch (error) {
            logger_1.logger.error('Failed to get best drive for library', error);
            res.status(500).json({ error: 'Failed to get best drive' });
        }
    });
    // Missing Episode Finder endpoints
    router.get('/missing/recent-series', authMiddleware, async (_req, res) => {
        try {
            // Get recently downloaded series from database
            const recentSeries = db.getDB().prepare(`
        SELECT DISTINCT series_name as Name, MIN(created_at) as firstDownload
        FROM download_jobs
        WHERE series_name IS NOT NULL 
        AND status IN ('completed', 'downloading', 'pending')
        GROUP BY series_name
        ORDER BY firstDownload DESC
        LIMIT 20
      `).all();
            res.json(recentSeries);
        }
        catch (error) {
            logger_1.logger.error('Failed to get recent series', error);
            res.status(500).json({ error: 'Failed to get recent series' });
        }
    });
    router.get('/missing/search-series', authMiddleware, async (req, res) => {
        try {
            const { q } = req.query;
            if (!q) {
                return res.json([]);
            }
            const emby1 = new emby_client_1.EmbyClient(process.env.EMBY1_URL, process.env.EMBY1_API_KEY);
            const results = await emby1.searchContent(q);
            const series = results.filter(item => item.Type === 'Series');
            res.json(series.map(s => ({
                Id: s.Id,
                Name: s.Name,
                ProductionYear: s.ProductionYear,
                PremiereDate: s.PremiereDate
            })));
        }
        catch (error) {
            logger_1.logger.error('Failed to search series', error);
            res.status(500).json({ error: 'Failed to search series' });
        }
    });
    const normalizeEpisodeTitle = (title) => {
        if (!title) {
            return null;
        }
        return title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim() || null;
    };
    router.get('/missing/compare/:seriesName', authMiddleware, async (req, res) => {
        try {
            const { seriesName } = req.params;
            const emby1 = new emby_client_1.EmbyClient(process.env.EMBY1_URL, process.env.EMBY1_API_KEY);
            const emby2 = new emby_client_1.EmbyClient(process.env.EMBY2_URL, process.env.EMBY2_API_KEY);
            logger_1.logger.info(`Comparing episodes for series: ${seriesName}`);
            // Search for series on both servers
            const emby1Results = await emby1.searchContent(seriesName);
            const emby1Series = emby1Results.find(item => item.Type === 'Series' &&
                (item.Name === seriesName || item.Name.toLowerCase() === seriesName.toLowerCase()));
            const emby2Results = await emby2.searchContent(seriesName);
            // More flexible matching for series name variations (case, "with" vs "With", etc.)
            const normalizedSearchName = seriesName.toLowerCase().replace(/\s+/g, ' ').trim();
            const emby2SeriesMatches = emby2Results.filter(item => {
                if (item.Type !== 'Series')
                    return false;
                const normalizedItemName = item.Name.toLowerCase().replace(/\s+/g, ' ').trim();
                return normalizedItemName === normalizedSearchName;
            });
            const emby2Series = emby2SeriesMatches[0] ?? null;
            logger_1.logger.info(`Emby 1 series found: ${emby1Series ? emby1Series.Name : 'Not found'}`);
            if (emby2SeriesMatches.length === 0) {
                logger_1.logger.info('Emby 2 series found: Not found');
            }
            else {
                logger_1.logger.info(`Emby 2 series matches: ${emby2SeriesMatches.map(s => `${s.Name} (${s.Id})`).join(', ')}`);
            }
            if (!emby1Series) {
                return res.status(404).json({ error: 'Series not found on Emby 1' });
            }
            // Get all episodes from Emby 1
            const emby1Seasons = await emby1.getSeasons(emby1Series.Id);
            const emby1Episodes = [];
            for (const season of emby1Seasons) {
                const episodes = await emby1.getEpisodes(season.Id);
                emby1Episodes.push(...episodes.map(ep => ({
                    ...ep,
                    SeasonNumber: season.IndexNumber || 0
                })));
            }
            // Get all episodes from Emby 2 if series exists
            const emby2Episodes = [];
            const seenEmby2EpisodeIds = new Set();
            if (emby2SeriesMatches.length > 0) {
                for (const match of emby2SeriesMatches) {
                    try {
                        logger_1.logger.debug(`[MissingCompare] Fetching Emby 2 seasons for series ${match.Name} (${match.Id}) path=${match.Path || 'unknown'}`);
                        const emby2Seasons = await emby2.getSeasons(match.Id);
                        logger_1.logger.debug(`[MissingCompare] Series ${match.Id} returned ${emby2Seasons.length} season(s) on Emby 2.`);
                        for (const season of emby2Seasons) {
                            try {
                                const episodes = await emby2.getEpisodes(season.Id);
                                logger_1.logger.debug(`[MissingCompare] Series ${match.Id} season ${season.IndexNumber ?? 'n/a'} contributed ${episodes.length} episode(s).`);
                                for (const ep of episodes) {
                                    if (ep?.Id && seenEmby2EpisodeIds.has(ep.Id)) {
                                        continue;
                                    }
                                    if (ep?.Id) {
                                        seenEmby2EpisodeIds.add(ep.Id);
                                    }
                                    emby2Episodes.push({
                                        ...ep,
                                        SeasonNumber: season.IndexNumber || 0
                                    });
                                }
                            }
                            catch (seasonError) {
                                logger_1.logger.warn(`[MissingCompare] Failed to load episodes for Emby 2 season ${season.Id} (${season.IndexNumber ?? 'n/a'})`, seasonError);
                            }
                        }
                    }
                    catch (seriesError) {
                        logger_1.logger.warn(`[MissingCompare] Failed to load seasons for Emby 2 series ${match.Id}`, seriesError);
                    }
                }
            }
            // Group episodes by season and compare
            const seasonMap = new Map();
            // Add all Emby 1 episodes
            emby1Episodes.forEach(ep => {
                const seasonNum = ep.SeasonNumber || ep.ParentIndexNumber || 0;
                if (!seasonMap.has(seasonNum)) {
                    seasonMap.set(seasonNum, {
                        seasonNumber: seasonNum,
                        emby1Episodes: [],
                        emby2Episodes: [],
                        missingEpisodes: [],
                        extraEpisodes: [],
                        matchedEpisodes: []
                    });
                }
                seasonMap.get(seasonNum).emby1Episodes.push(ep);
            });
            // Add Emby 2 episodes and find matches
            emby2Episodes.forEach(ep => {
                const seasonNum = ep.SeasonNumber || ep.ParentIndexNumber || 0;
                if (!seasonMap.has(seasonNum)) {
                    seasonMap.set(seasonNum, {
                        seasonNumber: seasonNum,
                        emby1Episodes: [],
                        emby2Episodes: [],
                        missingEpisodes: [],
                        extraEpisodes: [],
                        matchedEpisodes: []
                    });
                }
                seasonMap.get(seasonNum).emby2Episodes.push(ep);
            });
            // Find missing and matched episodes with richer matching and logging
            let totalMissing = 0;
            seasonMap.forEach(season => {
                const seasonLogPrefix = `[MissingCompare] ${seriesName} S${season.seasonNumber}`;
                const emby2IndexMap = new Map();
                const emby2NameMap = new Map();
                const emby2ProviderIdMap = new Map();
                const matchedEpisodeIds = new Set();
                const pushToMap = (map, key, episode) => {
                    if (!key && key !== 0) {
                        return;
                    }
                    const bucket = map.get(key);
                    if (bucket) {
                        bucket.push(episode);
                    }
                    else {
                        map.set(key, [episode]);
                    }
                };
                const takeFromBucket = (map, key) => {
                    if (!map.has(key)) {
                        return null;
                    }
                    const bucket = map.get(key);
                    if (!bucket || bucket.length === 0) {
                        map.delete(key);
                        return null;
                    }
                    const candidate = bucket.shift();
                    if (bucket.length === 0) {
                        map.delete(key);
                    }
                    return candidate ?? null;
                };
                const takeFromProviderMap = (value) => {
                    if (!value) {
                        return null;
                    }
                    return takeFromBucket(emby2ProviderIdMap, value);
                };
                season.emby2Episodes.forEach((ep2) => {
                    if (typeof ep2.IndexNumber === 'number') {
                        pushToMap(emby2IndexMap, ep2.IndexNumber, ep2);
                    }
                    const normalizedName = normalizeEpisodeTitle(ep2.Name);
                    if (normalizedName) {
                        pushToMap(emby2NameMap, normalizedName, ep2);
                    }
                    if (ep2.ProviderIds) {
                        Object.values(ep2.ProviderIds).forEach(providerValue => {
                            if (providerValue) {
                                pushToMap(emby2ProviderIdMap, String(providerValue), ep2);
                            }
                        });
                    }
                });
                season.emby1Episodes.forEach((ep1) => {
                    const epIndexRaw = ep1.IndexNumber ?? ep1.IndexNumberEnd ?? ep1.SortIndexNumber ?? ep1.IndexNumberStart;
                    const epIndexNumber = typeof epIndexRaw === 'number'
                        ? epIndexRaw
                        : (typeof epIndexRaw === 'string' ? parseInt(epIndexRaw, 10) : undefined);
                    const episodeLogBase = `${seasonLogPrefix}E${epIndexNumber ?? '??'} "${ep1.Name}"`;
                    let matched = null;
                    let matchReason = null;
                    if (typeof epIndexNumber === 'number') {
                        const candidate = takeFromBucket(emby2IndexMap, epIndexNumber);
                        if (candidate) {
                            matched = candidate;
                            matchReason = `index:${epIndexNumber}`;
                            matchedEpisodeIds.add(candidate.Id);
                            logger_1.logger.debug(`${episodeLogBase} matched on episode index ${epIndexNumber}.`);
                        }
                    }
                    if (!matched && ep1.ProviderIds) {
                        for (const value of Object.values(ep1.ProviderIds)) {
                            if (!value)
                                continue;
                            const candidate = takeFromProviderMap(String(value));
                            if (candidate) {
                                matched = candidate;
                                matchReason = `provider:${value}`;
                                matchedEpisodeIds.add(candidate.Id);
                                logger_1.logger.debug(`${episodeLogBase} matched on provider id ${value}.`);
                                break;
                            }
                        }
                    }
                    if (!matched) {
                        const normalizedName = normalizeEpisodeTitle(ep1.Name);
                        if (normalizedName) {
                            const candidate = takeFromBucket(emby2NameMap, normalizedName);
                            if (candidate) {
                                matched = candidate;
                                matchReason = `title:${normalizedName}`;
                                matchedEpisodeIds.add(candidate.Id);
                                logger_1.logger.debug(`${episodeLogBase} matched on normalized title.`);
                            }
                        }
                    }
                    if (matched) {
                        season.matchedEpisodes.push({ emby1: ep1, emby2: matched, matchReason });
                    }
                    else {
                        season.missingEpisodes.push(ep1);
                        totalMissing++;
                        logger_1.logger.warn(`${episodeLogBase} missing on Emby 2. Checked index/provider/title without success.`);
                    }
                });
                season.emby2Episodes.forEach((ep2) => {
                    if (!matchedEpisodeIds.has(ep2.Id)) {
                        const found = season.emby1Episodes.find((ep1) => ep1.IndexNumber === ep2.IndexNumber);
                        if (!found) {
                            season.extraEpisodes.push(ep2);
                        }
                    }
                });
                logger_1.logger.info(`${seasonLogPrefix}: Emby1=${season.emby1Episodes.length}, Emby2=${season.emby2Episodes.length}, matched=${season.matchedEpisodes.length}, missing=${season.missingEpisodes.length}, extra=${season.extraEpisodes.length}`);
            });
            const seasons = Array.from(seasonMap.values()).sort((a, b) => a.seasonNumber - b.seasonNumber);
            res.json({
                seriesName,
                emby1SeriesId: emby1Series.Id,
                emby2SeriesId: emby2Series?.Id || null,
                emby2SeriesMatches: emby2SeriesMatches.map(match => ({
                    id: match.Id,
                    path: match.Path,
                    providerIds: match.ProviderIds ?? null
                })),
                totalEmby1Episodes: emby1Episodes.length,
                totalEmby2Episodes: emby2Episodes.length,
                totalMissingEpisodes: totalMissing,
                seasons
            });
        }
        catch (error) {
            logger_1.logger.error('Failed to compare episodes', error);
            res.status(500).json({ error: 'Failed to compare episodes' });
        }
    });
    router.post('/missing/download', authMiddleware, async (req, res) => {
        try {
            const { episodes } = req.body;
            if (!episodes || !Array.isArray(episodes)) {
                return res.status(400).json({ error: 'Invalid episodes list' });
            }
            const LibraryDriveMapper = require('../services/library-drive-mapper').LibraryDriveMapper;
            const libraryDriveMapper = new LibraryDriveMapper(db, smartSync.downloadManager.getDriveManager());
            const driveManager = smartSync.downloadManager.getDriveManager();
            const driveInfoCache = new Map();
            const getDriveInfoCached = async (drivePath) => {
                if (driveInfoCache.has(drivePath)) {
                    return driveInfoCache.get(drivePath);
                }
                const info = await driveManager.getDriveInfo(drivePath);
                driveInfoCache.set(drivePath, info);
                return info;
            };
            const normalizeString = (value) => {
                if (typeof value === 'string') {
                    const trimmed = value.trim();
                    return trimmed.length > 0 ? trimmed : undefined;
                }
                if (value === undefined || value === null) {
                    return undefined;
                }
                const str = String(value).trim();
                return str.length > 0 ? str : undefined;
            };
            const downloadJobs = [];
            for (const episode of episodes) {
                try {
                    const seriesIdentifier = episode.SeriesId || episode.series_id || episode.SeriesIdentifier || episode.ParentSeriesId || null;
                    const libraryIdRaw = episode.LibraryId || episode.library_id || episode.ParentLibraryId || episode.SeriesLibraryId || null;
                    let resolvedTargetDrive;
                    let mappingDetails = null;
                    if (libraryIdRaw) {
                        const mappedDestination = libraryDriveMapper.resolveDestinationForLibrary(libraryIdRaw);
                        if (mappedDestination) {
                            resolvedTargetDrive = mappedDestination;
                            logger_1.logger.info(`Using mapped destination for missing episode library ${libraryIdRaw}: ${mappedDestination}`);
                        }
                        try {
                            const candidateMappings = libraryDriveMapper.getMappingsForLibrary(libraryIdRaw);
                            mappingDetails = candidateMappings.find((mapping) => {
                                const destination = mapping.destinationPath || mapping.drivePath;
                                return destination === resolvedTargetDrive;
                            }) || candidateMappings[0] || null;
                        }
                        catch (mappingError) {
                            logger_1.logger.warn(`Unable to resolve mapping metadata for library ${libraryIdRaw}`, mappingError);
                        }
                    }
                    if (!resolvedTargetDrive && seriesIdentifier) {
                        const preferred = smartSync.downloadManager.getPreferredDriveForSeries(seriesIdentifier);
                        if (preferred?.drivePath) {
                            resolvedTargetDrive = preferred.drivePath;
                            logger_1.logger.info(`Using preferred drive for series ${seriesIdentifier}: ${preferred.drivePath}`);
                        }
                    }
                    if (resolvedTargetDrive) {
                        try {
                            const driveInfo = await getDriveInfoCached(resolvedTargetDrive);
                            if (!driveInfo || !driveInfo.isMounted) {
                                logger_1.logger.warn(`Preferred drive ${resolvedTargetDrive} is not mounted. Skipping episode ${episode.Id}.`);
                                downloadJobs.push({ itemId: episode.Id, status: 'failed', error: `Preferred drive ${resolvedTargetDrive} is not mounted` });
                                continue;
                            }
                        }
                        catch (driveError) {
                            logger_1.logger.warn(`Unable to verify drive ${resolvedTargetDrive} for episode ${episode.Id}`, driveError);
                        }
                    }
                    const normalizedLibraryId = libraryIdRaw ? String(libraryIdRaw) : undefined;
                    const normalizedLibraryName = normalizeString(episode.LibraryName || episode.library_name || mappingDetails?.libraryName || episode.SeriesName);
                    const normalizedLibraryType = normalizeString(episode.LibraryType || episode.library_type || mappingDetails?.libraryType || episode.Type);
                    const jobId = await smartSync.downloadManager.addDownloadJob(episode.Id, episode.Name, episode.SeriesName, episode.SeasonNumber || episode.ParentIndexNumber, episode.IndexNumber, episode.MediaSources?.[0], resolvedTargetDrive, normalizedLibraryId, normalizedLibraryName, normalizedLibraryType, seriesIdentifier);
                    downloadJobs.push(jobId);
                    logger_1.logger.info(`Queued missing episode for download: ${episode.SeriesName} S${episode.SeasonNumber}E${episode.IndexNumber} - ${episode.Name}`);
                }
                catch (error) {
                    logger_1.logger.error(`Failed to queue episode ${episode.Name}:`, error);
                }
            }
            res.json({
                success: true,
                message: `Queued ${downloadJobs.length} episodes for download`,
                jobIds: downloadJobs
            });
        }
        catch (error) {
            logger_1.logger.error('Failed to queue missing episodes', error);
            res.status(500).json({ error: 'Failed to queue downloads' });
        }
    });
    // Azure Blob Storage endpoints
    router.post('/azure/configure', authMiddleware, async (req, res) => {
        try {
            const { storageName, accountName, accountKey, sasUrl, containerName, endpointUrl } = req.body;
            if (!storageName || !accountName || !containerName) {
                return res.status(400).json({ error: 'Storage name, account name, and container name are required' });
            }
            if (!accountKey && !sasUrl) {
                return res.status(400).json({ error: 'Either account key or SAS URL is required' });
            }
            const AzureStorageMount = require('../services/azure-storage-mount').AzureStorageMount;
            const azureMount = new AzureStorageMount();
            const success = await azureMount.configureAzureStorage({
                storageName,
                accountName,
                accountKey,
                sasUrl,
                containerName,
                mountPath: `/mnt/azure-${storageName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
                endpointUrl
            });
            res.json({ success });
        }
        catch (error) {
            logger_1.logger.error('Failed to configure Azure storage', {
                error: error instanceof Error ? error.message : error,
                stack: error instanceof Error ? error.stack : undefined,
                body: req.body
            });
            res.status(500).json({
                error: 'Failed to configure Azure storage',
                details: error instanceof Error ? error.message : 'Unknown error'
            });
        }
    });
    router.post('/azure/mount', authMiddleware, async (req, res) => {
        try {
            const { storageName, mountPath, containerName, prefix } = req.body;
            if (!storageName || !mountPath || !containerName) {
                return res.status(400).json({ error: 'Storage name, mount path, and container name are required' });
            }
            const AzureStorageMount = require('../services/azure-storage-mount').AzureStorageMount;
            const azureMount = new AzureStorageMount();
            // Get account info from existing config
            const configured = await azureMount.listConfiguredAzureStorages();
            const remoteName = `azure-${storageName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
            if (!configured.includes(remoteName)) {
                return res.status(400).json({ error: 'Azure storage not configured. Please configure first.' });
            }
            const success = await azureMount.mountAzureStorage({
                storageName,
                accountName: '', // Will be read from config
                containerName,
                mountPath,
                prefix
            });
            res.json({ success });
        }
        catch (error) {
            logger_1.logger.error('Failed to mount Azure storage', {
                error: error instanceof Error ? error.message : error,
                stack: error instanceof Error ? error.stack : undefined,
                body: req.body
            });
            res.status(500).json({
                error: 'Failed to mount Azure storage',
                details: error instanceof Error ? error.message : 'Unknown error'
            });
        }
    });
    router.post('/azure/unmount', authMiddleware, async (req, res) => {
        try {
            const { mountPath } = req.body;
            if (!mountPath) {
                return res.status(400).json({ error: 'Mount path is required' });
            }
            const AzureStorageMount = require('../services/azure-storage-mount').AzureStorageMount;
            const azureMount = new AzureStorageMount();
            const success = await azureMount.unmountAzureStorage(mountPath);
            res.json({ success });
        }
        catch (error) {
            logger_1.logger.error('Failed to unmount Azure storage', {
                error: error instanceof Error ? error.message : error,
                stack: error instanceof Error ? error.stack : undefined,
                body: req.body
            });
            res.status(500).json({
                error: 'Failed to unmount Azure storage',
                details: error instanceof Error ? error.message : 'Unknown error'
            });
        }
    });
    router.get('/azure/list', authMiddleware, async (_req, res) => {
        try {
            const AzureStorageMount = require('../services/azure-storage-mount').AzureStorageMount;
            const azureMount = new AzureStorageMount();
            const [configured, mounted] = await Promise.all([
                azureMount.listConfiguredAzureStorages(),
                azureMount.getMountedAzureStorages()
            ]);
            res.json({ configured, mounted });
        }
        catch (error) {
            logger_1.logger.error('Failed to list Azure storages', {
                error: error instanceof Error ? error.message : error,
                stack: error instanceof Error ? error.stack : undefined
            });
            res.status(500).json({
                error: 'Failed to list Azure storages',
                details: error instanceof Error ? error.message : 'Unknown error'
            });
        }
    });
    router.delete('/azure/delete/:storageName', authMiddleware, async (req, res) => {
        const { storageName } = req.params;
        try {
            if (!storageName) {
                return res.status(400).json({ error: 'Storage name is required' });
            }
            const AzureStorageMount = require('../services/azure-storage-mount').AzureStorageMount;
            const azureMount = new AzureStorageMount();
            const success = await azureMount.deleteAzureStorage(storageName);
            res.json({ success });
        }
        catch (error) {
            logger_1.logger.error('Failed to delete Azure storage', {
                error: error instanceof Error ? error.message : error,
                stack: error instanceof Error ? error.stack : undefined,
                storageName
            });
            res.status(500).json({
                error: 'Failed to delete Azure storage',
                details: error instanceof Error ? error.message : 'Unknown error'
            });
        }
    });
    router.post('/azure/cleanup-orphaned', authMiddleware, async (_req, res) => {
        try {
            const AzureStorageMount = require('../services/azure-storage-mount').AzureStorageMount;
            const azureMount = new AzureStorageMount();
            await azureMount.cleanupOrphanedMounts();
            // Return current status after cleanup
            const [configured, mounted] = await Promise.all([
                azureMount.listConfiguredAzureStorages(),
                azureMount.getMountedAzureStorages()
            ]);
            res.json({
                success: true,
                message: 'Orphaned mounts cleaned up',
                configured,
                mounted
            });
        }
        catch (error) {
            logger_1.logger.error('Failed to cleanup orphaned Azure mounts', {
                error: error instanceof Error ? error.message : error,
                stack: error instanceof Error ? error.stack : undefined
            });
            res.status(500).json({
                error: 'Failed to cleanup orphaned mounts',
                details: error instanceof Error ? error.message : 'Unknown error'
            });
        }
    });
    router.post('/azure/list-containers', authMiddleware, async (req, res) => {
        try {
            const { accountName, accountKey } = req.body;
            if (!accountName || !accountKey) {
                return res.status(400).json({ error: 'Account name and key are required' });
            }
            const AzureStorageMount = require('../services/azure-storage-mount').AzureStorageMount;
            const azureMount = new AzureStorageMount();
            const containers = await azureMount.listContainers(accountName, accountKey);
            res.json({ containers });
        }
        catch (error) {
            logger_1.logger.error('Failed to list containers', {
                error: error instanceof Error ? error.message : error,
                stack: error instanceof Error ? error.stack : undefined
            });
            res.status(500).json({
                error: 'Failed to list containers',
                details: error instanceof Error ? error.message : 'Unknown error'
            });
        }
    });
    // Rclone monitoring endpoints
    router.get('/rclone/status', authMiddleware, async (_req, res) => {
        try {
            const RcloneMonitorService = require('../services/rclone-monitor').RcloneMonitorService;
            const monitor = new RcloneMonitorService();
            const [mounts, diskSpace, version] = await Promise.all([
                monitor.getMountStatuses(),
                monitor.getSystemDiskSpace(),
                monitor.getRcloneVersion()
            ]);
            res.json({
                mounts,
                diskSpace,
                version,
                timestamp: new Date().toISOString()
            });
        }
        catch (error) {
            logger_1.logger.error('Failed to get rclone status', error);
            res.status(500).json({ error: 'Failed to get rclone status' });
        }
    });
    router.post('/rclone/cleanup', authMiddleware, async (req, res) => {
        try {
            const { olderThanHours = 24 } = req.body;
            const RcloneMonitorService = require('../services/rclone-monitor').RcloneMonitorService;
            const monitor = new RcloneMonitorService();
            const result = await monitor.cleanupCache(olderThanHours);
            res.json(result);
        }
        catch (error) {
            logger_1.logger.error('Failed to cleanup rclone cache', error);
            res.status(500).json({ error: 'Failed to cleanup cache' });
        }
    });
    router.post('/rclone/remount/:mountPoint', authMiddleware, async (req, res) => {
        try {
            const mountPoint = '/' + req.params.mountPoint.replace(/^\/+/, '');
            const RcloneMonitorService = require('../services/rclone-monitor').RcloneMonitorService;
            const monitor = new RcloneMonitorService();
            const success = await monitor.remountDrive(mountPoint);
            res.json({ success });
        }
        catch (error) {
            logger_1.logger.error('Failed to remount drive', error);
            res.status(500).json({ error: 'Failed to remount drive' });
        }
    });
    // File Explorer endpoints
    router.get('/file-explorer/mounts', authMiddleware, async (_req, res) => {
        try {
            const fileService = fileTransferService;
            await fileService.refreshMounts();
            const mounts = fileService.getMounts();
            res.json(mounts);
        }
        catch (error) {
            logger_1.logger.error('Failed to get mounts', error);
            res.status(500).json({ error: 'Failed to get mounts' });
        }
    });
    // Delete mount endpoint
    router.delete('/file-explorer/mounts/:mountName', authMiddleware, async (req, res) => {
        try {
            const { mountName } = req.params;
            if (!mountName) {
                return res.status(400).json({ error: 'Mount name is required' });
            }
            const fileService = fileTransferService;
            await fileService.refreshMounts();
            const mounts = fileService.getMounts();
            const targetMount = mounts.find((m) => m.name === mountName);
            if (!targetMount) {
                return res.status(404).json({ error: 'Mount not found' });
            }
            // Unmount the drive
            const unmountSuccess = await fileService.unmountDrive(targetMount.remoteName);
            if (!unmountSuccess) {
                logger_1.logger.warn(`Unmount reported issues for ${mountName} (${targetMount.remoteName})`);
            }
            // Remove from database if using one - create table if not exists
            try {
                const database = db.getDB();
                database.exec(`CREATE TABLE IF NOT EXISTS file_explorer_mounts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          type TEXT NOT NULL,
          remote_name TEXT NOT NULL,
          mount_path TEXT NOT NULL,
          status TEXT DEFAULT 'unmounted',
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          last_checked DATETIME
        )`);
                const safeName = targetMount.name || mountName;
                database.prepare('DELETE FROM file_explorer_mounts WHERE LOWER(name) = LOWER(?) OR remote_name = ? OR mount_path = ?')
                    .run(safeName, targetMount.remoteName, targetMount.mountPath);
            }
            catch (dbError) {
                logger_1.logger.warn('Database operation failed:', dbError);
            }
            await fileService.refreshMounts();
            res.json({ success: true, message: `Mount ${mountName} deleted successfully` });
        }
        catch (error) {
            logger_1.logger.error('Failed to delete mount', error);
            res.status(500).json({ error: 'Failed to delete mount' });
        }
    });
    router.get('/file-explorer/files', authMiddleware, async (req, res) => {
        try {
            const { mount, path: filePath = '' } = req.query;
            if (!mount) {
                return res.status(400).json({ error: 'Mount name is required' });
            }
            const fileService = fileTransferService;
            await fileService.refreshMounts();
            const mounts = fileService.getMounts();
            const targetMount = mounts.find((m) => m.name === mount);
            if (!targetMount) {
                return res.status(404).json({ error: 'Mount not found' });
            }
            const files = await fileService.listFiles(targetMount.mountPath, filePath);
            res.json(files);
        }
        catch (error) {
            logger_1.logger.error('Failed to list files', error);
            res.status(500).json({ error: 'Failed to list files' });
        }
    });
    router.post('/file-explorer/mount', authMiddleware, async (req, res) => {
        try {
            const { type, name, remoteName, endpoint, accessKey, secretKey, bucket, mountPath } = req.body;
            if (!type || !name || !mountPath) {
                return res.status(400).json({ error: 'Type, name and mount path are required' });
            }
            const fileService = fileTransferService;
            let success = false;
            if (type === 'gdrive') {
                if (!remoteName) {
                    return res.status(400).json({ error: 'Remote name is required for Google Drive' });
                }
                success = await fileService.mountGoogleDrive(name, remoteName, mountPath);
            }
            else if (type === 's3') {
                if (!endpoint || !accessKey || !secretKey || !bucket) {
                    return res.status(400).json({ error: 'Endpoint, access key, secret key and bucket are required for S3' });
                }
                success = await fileService.mountS3Storage(name, endpoint, accessKey, secretKey, bucket, mountPath);
            }
            res.json({ success });
        }
        catch (error) {
            logger_1.logger.error('Failed to mount drive', error);
            res.status(500).json({ error: 'Failed to mount drive' });
        }
    });
    router.delete('/file-explorer/unmount/:name', authMiddleware, async (req, res) => {
        try {
            const { name } = req.params;
            if (!name) {
                return res.status(400).json({ error: 'Mount name is required' });
            }
            const fileService = fileTransferService;
            const success = await fileService.unmount(name);
            res.json({ success });
        }
        catch (error) {
            logger_1.logger.error('Failed to unmount drive', error);
            res.status(500).json({ error: 'Failed to unmount drive' });
        }
    });
    router.get('/file-explorer/transfers', authMiddleware, async (_req, res) => {
        try {
            logger_1.logger.debug('=== GETTING TRANSFERS ===');
            const fileService = fileTransferService;
            const transfers = fileService.getTransfers();
            logger_1.logger.debug(`Retrieved ${transfers.length} transfers:`);
            transfers.forEach((transfer, index) => {
                logger_1.logger.debug(`Transfer ${index + 1}:`);
                logger_1.logger.debug(`  ID: ${transfer.id}`);
                logger_1.logger.debug(`  Source: ${transfer.sourcePath}`);
                logger_1.logger.debug(`  Destination: ${transfer.destinationPath}`);
                logger_1.logger.debug(`  Status: ${transfer.status}`);
                logger_1.logger.debug(`  Progress: ${transfer.progress}%`);
                logger_1.logger.debug(`  Speed: ${transfer.speed || 'N/A'}`);
                logger_1.logger.debug(`  ETA: ${transfer.eta || 'N/A'}`);
                logger_1.logger.debug(`  Operation: ${transfer.operation}`);
                logger_1.logger.debug(`  Type: ${transfer.type}`);
                logger_1.logger.debug(`  Current file: ${transfer.currentFile || 'N/A'}`);
            });
            logger_1.logger.debug(`Sending transfers response to frontend`);
            res.json(transfers);
        }
        catch (error) {
            logger_1.logger.error('Failed to get transfers', error);
            res.status(500).json({ error: 'Failed to get transfers' });
        }
    });
    router.post('/file-explorer/transfers/clear', authMiddleware, async (_req, res) => {
        try {
            const fileService = fileTransferService;
            fileService.clearCompleted();
            res.json({ success: true });
        }
        catch (error) {
            logger_1.logger.error('Failed to clear completed transfers', error);
            res.status(500).json({ error: 'Failed to clear completed transfers' });
        }
    });
    router.post('/file-explorer/transfer', authMiddleware, async (req, res) => {
        try {
            const { sourcePath, destinationPath, sourceMount, destinationMount, operation = 'copy' } = req.body;
            if (!sourcePath || !destinationPath || !sourceMount || !destinationMount) {
                return res.status(400).json({ error: 'Source and destination paths and mounts are required' });
            }
            const fileService = fileTransferService;
            const jobId = await fileService.createTransfer(sourcePath, destinationPath, sourceMount, destinationMount, operation);
            res.json({ jobId });
        }
        catch (error) {
            logger_1.logger.error('Failed to create transfer', error);
            res.status(500).json({ error: 'Failed to create transfer' });
        }
    });
    router.post('/file-explorer/transfer/:id/pause', authMiddleware, async (req, res) => {
        try {
            const { id } = req.params;
            const fileService = fileTransferService;
            await fileService.pauseTransfer(id);
            res.json({ success: true });
        }
        catch (error) {
            logger_1.logger.error('Failed to pause transfer', error);
            res.status(500).json({ error: 'Failed to pause transfer' });
        }
    });
    router.post('/file-explorer/transfer/:id/resume', authMiddleware, async (req, res) => {
        try {
            const { id } = req.params;
            const fileService = fileTransferService;
            await fileService.resumeTransfer(id);
            res.json({ success: true });
        }
        catch (error) {
            logger_1.logger.error('Failed to resume transfer', error);
            res.status(500).json({ error: 'Failed to resume transfer' });
        }
    });
    router.post('/file-explorer/transfer/:id/cancel', authMiddleware, async (req, res) => {
        try {
            const { id } = req.params;
            const fileService = fileTransferService;
            await fileService.cancelTransfer(id);
            res.json({ success: true });
        }
        catch (error) {
            logger_1.logger.error('Failed to cancel transfer', error);
            res.status(500).json({ error: 'Failed to cancel transfer' });
        }
    });
    // Delete file or folder endpoint
    router.post('/file-explorer/delete', authMiddleware, async (req, res) => {
        try {
            const { path: filePath, type, mountName } = req.body;
            logger_1.logger.info('=== DELETE REQUEST RECEIVED ===');
            logger_1.logger.info(`Path: ${filePath}`);
            logger_1.logger.info(`Type: ${type}`);
            logger_1.logger.info(`Mount: ${mountName}`);
            if (!filePath || !type || !mountName) {
                logger_1.logger.error('Missing required parameters');
                return res.status(400).json({ error: 'Path, type, and mount name are required' });
            }
            const fileService = fileTransferService;
            // Get the mount to find the remote name
            logger_1.logger.info('Refreshing mounts...');
            await fileService.refreshMounts();
            const mounts = fileService.getMounts();
            logger_1.logger.info(`Found ${mounts.length} mounts`);
            const mount = mounts.find((m) => m.name === mountName);
            if (!mount) {
                logger_1.logger.error(`Mount not found: ${mountName}`);
                logger_1.logger.info('Available mounts:', mounts.map((m) => m.name));
                return res.status(404).json({ error: 'Mount not found' });
            }
            logger_1.logger.info(`Mount found - Type: ${mount.type}, Remote: ${mount.remoteName}, Path: ${mount.mountPath}`);
            // Use rclone to delete the file or folder
            const { exec } = require('child_process');
            const { promisify } = require('util');
            const execAsync = promisify(exec);
            // Convert mount path to remote path for better deletion
            logger_1.logger.info(`Original file path: ${filePath}`);
            logger_1.logger.info(`Mount path to remove: ${mount.mountPath}`);
            const relativePath = filePath.replace(mount.mountPath, '').replace(/^\//, '');
            logger_1.logger.info(`Relative path: ${relativePath}`);
            let remotePath = `${mount.remoteName}:${relativePath}`;
            logger_1.logger.info(`Initial remote path: ${remotePath}`);
            // For S3, we need to extract the bucket from the mount command
            if (mount.type === 's3') {
                logger_1.logger.info('Mount is S3, extracting bucket...');
                try {
                    // Get the bucket from the mount command (format: remote:bucket)
                    const mountCmd = `mount | grep "${mount.remoteName}" | head -1`;
                    logger_1.logger.info(`Running: ${mountCmd}`);
                    const { stdout: mountInfo } = await execAsync(mountCmd);
                    logger_1.logger.info(`Mount info: ${mountInfo}`);
                    const match = mountInfo.match(new RegExp(`${mount.remoteName}:([^\\s]+)`));
                    if (match && match[1]) {
                        const bucket = match[1];
                        remotePath = `${mount.remoteName}:${bucket}/${relativePath}`;
                        logger_1.logger.info(`✓ Extracted bucket from mount: ${bucket}`);
                        logger_1.logger.info(`✓ Final S3 remote path: ${remotePath}`);
                    }
                    else {
                        logger_1.logger.warn('No bucket found in mount output');
                    }
                }
                catch (error) {
                    logger_1.logger.warn(`Could not extract bucket from mount: ${error.message}`);
                    // Fallback to config check
                    try {
                        const configCmd = `rclone config show ${mount.remoteName} | grep "^bucket = " | cut -d' ' -f3`;
                        logger_1.logger.info(`Trying config: ${configCmd}`);
                        const { stdout } = await execAsync(configCmd);
                        const bucket = stdout.trim();
                        if (bucket) {
                            remotePath = `${mount.remoteName}:${bucket}/${relativePath}`;
                            logger_1.logger.info(`✓ Got bucket from config: ${bucket}`);
                        }
                        else {
                            logger_1.logger.warn('No bucket in config');
                        }
                    }
                    catch (err) {
                        logger_1.logger.warn(`Config check failed: ${err.message}`);
                    }
                }
            }
            // Use appropriate delete command based on mount type
            logger_1.logger.info(`Attempting to delete ${type}: ${remotePath}`);
            try {
                if (mount.type === 'smb') {
                    // For SMB mounts, use direct filesystem operations
                    logger_1.logger.info('SMB mount detected, using filesystem commands');
                    const fullPath = filePath;
                    logger_1.logger.info(`Full filesystem path: ${fullPath}`);
                    if (type === 'folder') {
                        // For folders, try rmdir first, then rm -rf if not empty
                        try {
                            const rmdirCmd = `rmdir "${fullPath}"`;
                            logger_1.logger.info(`Trying rmdir: ${rmdirCmd}`);
                            const { stdout: rmdirOut } = await execAsync(rmdirCmd, { timeout: 5000 });
                            logger_1.logger.info(`Folder removed with rmdir: ${rmdirOut || 'Success'}`);
                        }
                        catch (rmdirError) {
                            // If rmdir fails, folder is not empty, use rm -rf
                            logger_1.logger.info('Folder not empty, using rm -rf');
                            const rmCmd = `rm -rf "${fullPath}"`;
                            logger_1.logger.info(`Executing: ${rmCmd}`);
                            const { stdout: rmOut } = await execAsync(rmCmd, { timeout: 30000 });
                            logger_1.logger.info(`Folder removed: ${rmOut || 'Success'}`);
                        }
                    }
                    else {
                        // For files, use rm
                        const rmCmd = `rm -f "${fullPath}"`;
                        logger_1.logger.info(`Deleting file: ${rmCmd}`);
                        const { stdout } = await execAsync(rmCmd, { timeout: 30000 });
                        logger_1.logger.info(`File deleted: ${stdout || 'Success'}`);
                    }
                }
                else {
                    // For rclone-based mounts (Google Drive, S3, Azure)
                    logger_1.logger.info('Rclone mount detected, using rclone commands');
                    if (type === 'folder') {
                        // First try rmdir (for empty folders), then purge if that fails
                        try {
                            const rmdirCmd = `rclone rmdir "${remotePath}" 2>&1`;
                            logger_1.logger.info(`Trying rmdir: ${rmdirCmd}`);
                            const { stdout: rmdirOut } = await execAsync(rmdirCmd, { timeout: 5000 });
                            logger_1.logger.info(`Folder removed with rmdir: ${rmdirOut || 'Success'}`);
                        }
                        catch (rmdirError) {
                            // If rmdir fails, folder is not empty, use purge
                            logger_1.logger.info('Folder not empty, using purge');
                            const purgeCmd = `rclone purge "${remotePath}" 2>&1`;
                            const { stdout: purgeOut } = await execAsync(purgeCmd, { timeout: 30000 });
                            logger_1.logger.info(`Folder purged: ${purgeOut || 'Success'}`);
                            // After purge, try rmdir again to remove the directory marker
                            try {
                                await execAsync(`rclone rmdir "${remotePath}" 2>&1`, { timeout: 5000 });
                            }
                            catch {
                                // Ignore - directory might already be gone
                            }
                        }
                    }
                    else {
                        // For files, use deletefile
                        const deleteCmd = `rclone deletefile "${remotePath}" 2>&1`;
                        logger_1.logger.info(`Deleting file: ${deleteCmd}`);
                        const { stdout } = await execAsync(deleteCmd, { timeout: 30000 });
                        logger_1.logger.info(`File deleted: ${stdout || 'Success'}`);
                    }
                }
                logger_1.logger.info('=== DELETE OPERATION COMPLETED SUCCESSFULLY ===');
                logger_1.logger.info(`Deleted: ${remotePath}`);
                res.json({ success: true, message: `${type === 'folder' ? 'Folder' : 'File'} deleted successfully` });
            }
            catch (error) {
                logger_1.logger.error('=== DELETE OPERATION FAILED ===');
                logger_1.logger.error(`Error message: ${error.message}`);
                logger_1.logger.error(`Error code: ${error.code}`);
                logger_1.logger.error(`Stderr: ${error.stderr}`);
                logger_1.logger.error(`Stdout: ${error.stdout}`);
                logger_1.logger.error(`Full error:`, error);
                throw error;
            }
        }
        catch (error) {
            logger_1.logger.error('=== REQUEST FAILED ===');
            logger_1.logger.error('Final error:', error);
            res.status(500).json({
                error: error.message || 'Failed to delete item',
                details: error.stderr || error.stdout || 'No additional details'
            });
        }
    });
    // Movie management endpoints
    router.get('/movies/libraries', authMiddleware, async (_req, res) => {
        try {
            logger_1.logger.info('Getting movie libraries from Emby 1...');
            const emby1 = new emby_client_1.EmbyClient(process.env.EMBY1_URL, process.env.EMBY1_API_KEY);
            const libraries = await emby1.getMovieLibraries();
            // Get current selections from database
            const dbLibraries = db.getMovieLibraries();
            const selections = new Map(dbLibraries.map(lib => [lib.library_id, lib.is_selected]));
            // Merge with Emby library data
            const mergedLibraries = libraries.map(lib => ({
                ...lib,
                is_selected: selections.get(lib.Id) || false,
                library_id: lib.Id,
                library_name: lib.Name
            }));
            logger_1.logger.info(`Found ${mergedLibraries.length} movie libraries`);
            res.json(mergedLibraries);
        }
        catch (error) {
            logger_1.logger.error('Failed to get movie libraries', error);
            res.status(500).json({ error: 'Failed to get movie libraries' });
        }
    });
    router.post('/movies/libraries/configure', authMiddleware, async (req, res) => {
        try {
            logger_1.logger.info('=== CONFIGURING MOVIE LIBRARIES ===');
            const { selectedLibraries } = req.body;
            logger_1.logger.info('Request body:', req.body);
            if (!Array.isArray(selectedLibraries)) {
                logger_1.logger.error('selectedLibraries is not an array:', selectedLibraries);
                return res.status(400).json({ error: 'selectedLibraries must be an array' });
            }
            logger_1.logger.info(`Received ${selectedLibraries.length} selected library IDs: ${selectedLibraries.join(', ')}`);
            // Get all libraries from Emby 1
            logger_1.logger.info('Fetching all movie libraries from Emby 1...');
            const emby1 = new emby_client_1.EmbyClient(process.env.EMBY1_URL, process.env.EMBY1_API_KEY);
            const allLibraries = await emby1.getMovieLibraries();
            logger_1.logger.info(`Found ${allLibraries.length} movie libraries on Emby 1:`, allLibraries.map(lib => `"${lib.Name}" (${lib.Id})`));
            // Update database with selections
            logger_1.logger.info('Updating database with library selections...');
            const transaction = db.getDB().transaction(() => {
                for (const library of allLibraries) {
                    const isSelected = selectedLibraries.includes(library.Id);
                    logger_1.logger.info(`  Library "${library.Name}" (${library.Id}): ${isSelected ? 'SELECTED' : 'NOT SELECTED'}`);
                    db.upsertMovieLibrary(library.Id, library.Name, isSelected);
                }
            });
            transaction();
            // Verify what was saved
            const savedSelections = db.getSelectedMovieLibraries();
            logger_1.logger.info(`✓ Configuration saved. ${savedSelections.length} libraries now selected:`);
            savedSelections.forEach(lib => {
                logger_1.logger.info(`  - "${lib.library_name}" (${lib.library_id})`);
            });
            res.json({
                message: 'Movie library configuration updated',
                selectedCount: savedSelections.length,
                selectedLibraries: savedSelections.map(lib => lib.library_name)
            });
        }
        catch (error) {
            logger_1.logger.error('Failed to configure movie libraries:', error);
            logger_1.logger.error('Error stack:', error.stack);
            res.status(500).json({
                error: 'Failed to configure movie libraries',
                details: error.message
            });
        }
    });
    router.get('/movies/latest', authMiddleware, async (_req, res) => {
        try {
            logger_1.logger.info('=== GETTING CACHED LATEST MOVIES ===');
            // Get cached movies with detailed logging
            const cachedMovies = db.getLatestMoviesCache(100);
            logger_1.logger.info(`Retrieved ${cachedMovies.length} cached movies from database`);
            if (cachedMovies.length === 0) {
                logger_1.logger.warn('No movies found in cache - user may need to run sync first');
                return res.json({
                    movies: [],
                    message: 'No movies in cache. Please run "Sync Emby" first.',
                    needsSync: true
                });
            }
            // Log some sample data for debugging
            logger_1.logger.info(`First movie in cache: "${cachedMovies[0].name}" (ID: ${cachedMovies[0].emby1_item_id})`);
            logger_1.logger.info(`Movie metadata sample: ${cachedMovies[0].metadata.substring(0, 100)}...`);
            // Count movies by availability status
            const availableCount = cachedMovies.filter(m => !m.is_on_emby2).length;
            const onEmby2Count = cachedMovies.filter(m => m.is_on_emby2).length;
            logger_1.logger.info(`Movies available for download: ${availableCount}`);
            logger_1.logger.info(`Movies already on Emby 2: ${onEmby2Count}`);
            // Parse metadata for each movie to provide proper structure
            const moviesWithParsedMetadata = cachedMovies.map(movie => {
                try {
                    const metadata = JSON.parse(movie.metadata || '{}');
                    return {
                        ...movie,
                        // Expose key metadata fields at top level for easy access
                        Id: movie.emby1_item_id,
                        Name: metadata.Name || movie.name,
                        Type: metadata.Type || 'Movie',
                        ProductionYear: metadata.ProductionYear,
                        CommunityRating: metadata.CommunityRating,
                        CriticRating: metadata.CriticRating,
                        RunTimeTicks: metadata.RunTimeTicks,
                        Genres: metadata.Genres || [],
                        Overview: metadata.Overview,
                        MediaSources: metadata.MediaSources,
                        ImageTags: metadata.ImageTags,
                        BackdropImageTags: metadata.BackdropImageTags,
                        PremiereDate: metadata.PremiereDate || movie.premiere_date
                    };
                }
                catch (e) {
                    logger_1.logger.warn(`Failed to parse metadata for movie ${movie.emby1_item_id}`);
                    return {
                        ...movie,
                        Id: movie.emby1_item_id,
                        Name: movie.name,
                        Type: 'Movie'
                    };
                }
            });
            res.json(moviesWithParsedMetadata);
        }
        catch (error) {
            logger_1.logger.error('Failed to get latest movies:', error);
            logger_1.logger.error('Error stack:', error.stack);
            res.status(500).json({
                error: 'Failed to get latest movies',
                details: error.message
            });
        }
    });
    router.post('/movies/sync-latest', authMiddleware, async (_req, res) => {
        try {
            logger_1.logger.info('=== STARTING MOVIE SYNC PROCESS ===');
            // Get selected libraries with verbose logging
            logger_1.logger.info('Step 1: Getting selected movie libraries from database...');
            const selectedLibraries = db.getSelectedMovieLibraries();
            logger_1.logger.info(`Found ${selectedLibraries.length} selected libraries in database:`, selectedLibraries);
            if (selectedLibraries.length === 0) {
                logger_1.logger.error('ERROR: No movie libraries selected in database');
                return res.status(400).json({
                    error: 'No movie libraries selected. Please configure movie libraries first.'
                });
            }
            const libraryIds = selectedLibraries.map(lib => lib.library_id);
            logger_1.logger.info(`Step 2: Extracted library IDs: ${libraryIds.join(', ')}`);
            // Test Emby 1 connection
            logger_1.logger.info('Step 3: Testing Emby 1 connection...');
            logger_1.logger.info(`Emby 1 URL: ${process.env.EMBY1_URL}`);
            logger_1.logger.info(`Emby 1 API Key: ${process.env.EMBY1_API_KEY ? '[CONFIGURED]' : '[MISSING]'}`);
            const emby1 = new emby_client_1.EmbyClient(process.env.EMBY1_URL, process.env.EMBY1_API_KEY);
            try {
                const systemInfo = await emby1.getSystemInfo();
                logger_1.logger.info(`✓ Emby 1 connection successful. Server: ${systemInfo.ServerName}, Version: ${systemInfo.Version}`);
            }
            catch (emby1Error) {
                logger_1.logger.error('✗ Failed to connect to Emby 1:', emby1Error);
                return res.status(500).json({
                    error: 'Failed to connect to Emby 1',
                    details: emby1Error.message
                });
            }
            // Get latest movies from each library individually for better error handling
            logger_1.logger.info('Step 4: Fetching latest movies from each library...');
            const allMovies = [];
            for (let i = 0; i < libraryIds.length; i++) {
                const libraryId = libraryIds[i];
                const libraryName = selectedLibraries[i].library_name;
                try {
                    logger_1.logger.info(`  Fetching from library "${libraryName}" (ID: ${libraryId})...`);
                    const response = await emby1.client.get('/Items', {
                        params: {
                            ParentId: libraryId,
                            IncludeItemTypes: 'Movie',
                            Recursive: true,
                            Fields: 'BasicSyncInfo,Overview,Year,PremiereDate,Genres,ProductionYear,CommunityRating,ProviderIds,MediaSources,Path,DateCreated',
                            SortBy: 'DateCreated',
                            SortOrder: 'Descending',
                            Limit: Math.ceil(100 / libraryIds.length),
                            EnableImages: true,
                            EnableUserData: false,
                            EnableTotalRecordCount: false
                        }
                    });
                    if (response.data && response.data.Items) {
                        logger_1.logger.info(`  ✓ Found ${response.data.Items.length} movies in "${libraryName}"`);
                        // Add library_id to each movie for proper database storage
                        const moviesWithLibraryId = response.data.Items.map((movie) => ({
                            ...movie,
                            LibraryId: libraryId, // Ensure library_id is set
                            LibraryName: libraryName
                        }));
                        allMovies.push(...moviesWithLibraryId);
                        // Log first movie for debugging
                        if (response.data.Items.length > 0) {
                            const firstMovie = response.data.Items[0];
                            logger_1.logger.info(`  Sample movie: "${firstMovie.Name}" (${firstMovie.ProductionYear}) - DateCreated: ${firstMovie.DateCreated}`);
                            logger_1.logger.info(`  Library assigned: ${libraryId} (${libraryName})`);
                        }
                    }
                    else {
                        logger_1.logger.warn(`  ⚠ No movies found in "${libraryName}" - Response structure:`, response.data);
                    }
                }
                catch (libraryError) {
                    logger_1.logger.error(`  ✗ Failed to fetch movies from library "${libraryName}":`, libraryError);
                    // Continue with other libraries
                }
            }
            // Sort all movies by DateCreated
            const sortedMovies = allMovies
                .sort((a, b) => {
                const dateA = new Date(a.DateCreated || '1970-01-01').getTime();
                const dateB = new Date(b.DateCreated || '1970-01-01').getTime();
                return dateB - dateA; // Descending order
            })
                .slice(0, 100);
            logger_1.logger.info(`Step 5: Retrieved total of ${allMovies.length} movies, keeping latest ${sortedMovies.length}`);
            if (sortedMovies.length === 0) {
                logger_1.logger.error('ERROR: No movies retrieved from any library');
                return res.status(500).json({
                    error: 'No movies found in selected libraries',
                    details: 'Check if libraries contain movies and have proper access'
                });
            }
            // Cache the movies with verbose logging
            logger_1.logger.info('Step 6: Caching movies in database...');
            try {
                db.cacheLatestMovies(sortedMovies);
                logger_1.logger.info(`✓ Successfully cached ${sortedMovies.length} movies`);
                // Verify cache
                const cachedMovies = db.getLatestMoviesCache(5);
                logger_1.logger.info(`✓ Cache verification: ${cachedMovies.length} movies in cache`);
                if (cachedMovies.length > 0) {
                    logger_1.logger.info(`  First cached movie: "${cachedMovies[0].name}"`);
                }
            }
            catch (cacheError) {
                logger_1.logger.error('✗ Failed to cache movies:', cacheError);
                return res.status(500).json({
                    error: 'Failed to cache movies',
                    details: cacheError.message
                });
            }
            // Check availability on Emby 2 with better error handling
            logger_1.logger.info('Step 7: Checking movie availability on Emby 2...');
            let checkedCount = 0;
            let emby2Available = true;
            try {
                const emby2 = new emby_client_1.EmbyClient(process.env.EMBY2_URL, process.env.EMBY2_API_KEY);
                const emby2SystemInfo = await emby2.getSystemInfo();
                logger_1.logger.info(`✓ Emby 2 connection successful. Server: ${emby2SystemInfo.ServerName}`);
                for (const movie of sortedMovies) {
                    try {
                        // Search for the movie on Emby 2
                        const emby2Results = await emby2.searchContent(movie.Name);
                        const matchingMovie = emby2Results.find(item => item.Type === 'Movie' &&
                            item.Name.toLowerCase() === movie.Name.toLowerCase() &&
                            (item.ProductionYear === movie.ProductionYear || !movie.ProductionYear));
                        if (matchingMovie) {
                            db.updateMovieEmby2Status(movie.Id, true, matchingMovie.Id);
                            logger_1.logger.debug(`  ✓ Movie "${movie.Name}" found on Emby 2`);
                        }
                        else {
                            db.updateMovieEmby2Status(movie.Id, false);
                            logger_1.logger.debug(`  - Movie "${movie.Name}" not found on Emby 2`);
                        }
                        checkedCount++;
                    }
                    catch (movieCheckError) {
                        logger_1.logger.warn(`  ⚠ Failed to check movie "${movie.Name}" on Emby 2:`, movieCheckError);
                        db.updateMovieEmby2Status(movie.Id, false);
                    }
                    // Add small delay to avoid overwhelming the server
                    if (checkedCount % 10 === 0) {
                        logger_1.logger.info(`  Progress: Checked ${checkedCount}/${sortedMovies.length} movies`);
                        await new Promise(resolve => setTimeout(resolve, 100));
                    }
                }
            }
            catch (emby2Error) {
                logger_1.logger.error('✗ Failed to connect to Emby 2, skipping availability check:', emby2Error);
                emby2Available = false;
            }
            logger_1.logger.info('=== MOVIE SYNC PROCESS COMPLETED ===');
            logger_1.logger.info(`✓ Movies processed: ${sortedMovies.length}`);
            logger_1.logger.info(`✓ Movies cached in database: ${sortedMovies.length}`);
            logger_1.logger.info(`✓ Movies checked against Emby 2: ${checkedCount}`);
            res.json({
                success: true,
                message: 'Latest movies synced successfully',
                moviesProcessed: sortedMovies.length,
                checkedAgainstEmby2: checkedCount,
                emby2Available: emby2Available,
                librariesProcessed: selectedLibraries.map(lib => lib.library_name)
            });
        }
        catch (error) {
            logger_1.logger.error('=== MOVIE SYNC PROCESS FAILED ===', error);
            logger_1.logger.error('Error stack:', error.stack);
            res.status(500).json({
                error: 'Failed to sync latest movies',
                details: error.message
            });
        }
    });
    router.get('/movies/search', authMiddleware, async (req, res) => {
        try {
            const { query, source = 'cached' } = req.query;
            if (!query || typeof query !== 'string') {
                return res.status(400).json({ error: 'Search query required' });
            }
            logger_1.logger.info(`Searching movies: "${query}" (source: ${source})`);
            if (source === 'live') {
                // Live search on Emby 1
                const selectedLibraries = db.getSelectedMovieLibraries();
                if (selectedLibraries.length === 0) {
                    return res.status(400).json({
                        error: 'No movie libraries selected. Please configure movie libraries first.'
                    });
                }
                const libraryIds = selectedLibraries.map(lib => lib.library_id);
                const emby1 = new emby_client_1.EmbyClient(process.env.EMBY1_URL, process.env.EMBY1_API_KEY);
                const searchResults = await emby1.searchMoviesInLibraries(query, libraryIds, 50);
                logger_1.logger.info(`Live search returned ${searchResults.length} results`);
                res.json(searchResults);
            }
            else {
                // Search cached movies
                const searchResults = db.searchLatestMovies(query);
                logger_1.logger.info(`Cached search returned ${searchResults.length} results`);
                res.json(searchResults);
            }
        }
        catch (error) {
            logger_1.logger.error('Movie search failed', error);
            res.status(500).json({ error: 'Search failed' });
        }
    });
    router.post('/downloads/batch', authMiddleware, async (req, res) => {
        try {
            const { items, targetDrive } = req.body;
            const LibraryDriveMapper = require('../services/library-drive-mapper').LibraryDriveMapper;
            const libraryDriveMapper = new LibraryDriveMapper(db, smartSync.downloadManager.getDriveManager());
            const driveManager = smartSync.downloadManager.getDriveManager();
            const driveInfoCache = new Map();
            const getDriveInfoCached = async (drivePath) => {
                if (driveInfoCache.has(drivePath)) {
                    return driveInfoCache.get(drivePath);
                }
                const info = await driveManager.getDriveInfo(drivePath);
                driveInfoCache.set(drivePath, info);
                return info;
            };
            logger_1.logger.info('=== DOWNLOAD BATCH REQUEST ===');
            logger_1.logger.info(`Items received: ${JSON.stringify(items, null, 2)}`);
            logger_1.logger.info(`Target drive (requested): ${targetDrive}`);
            if (!Array.isArray(items) || items.length === 0) {
                logger_1.logger.error('Download batch failed: Items array is required');
                return res.status(400).json({ error: 'Items array is required' });
            }
            const providedTargetDrive = typeof targetDrive === 'string' && targetDrive.trim().length > 0
                ? targetDrive.trim()
                : '';
            logger_1.logger.info(`Processing batch download for ${items.length} items to drive: ${targetDrive}`);
            const normalizeString = (value) => {
                if (typeof value === 'string') {
                    const trimmed = value.trim();
                    return trimmed.length > 0 ? trimmed : undefined;
                }
                if (value === undefined || value === null) {
                    return undefined;
                }
                const str = String(value).trim();
                return str.length > 0 ? str : undefined;
            };
            const results = [];
            for (const item of items) {
                try {
                    const itemId = item.Id || item.id;
                    const itemType = item.Type || 'Unknown';
                    const seriesIdentifier = item.SeriesId || item.series_id || item.ParentSeriesId || item.CollectionId || null;
                    logger_1.logger.info(`Processing item: ${item.Name || 'Unknown'} (ID: ${itemId}, Type: ${itemType})`);
                    logger_1.logger.info(`Item details: ${JSON.stringify(item)}`);
                    const libraryIdRaw = item.library_id || item.libraryId || item.LibraryId || item.ParentLibraryId || item.CollectionId || null;
                    let resolvedTargetDrive = providedTargetDrive;
                    let libraryMappingDetails = null;
                    if (libraryIdRaw) {
                        const mappedDestination = libraryDriveMapper.resolveDestinationForLibrary(libraryIdRaw);
                        if (mappedDestination) {
                            resolvedTargetDrive = mappedDestination;
                            logger_1.logger.info(`Using mapped destination for library ${libraryIdRaw}: ${mappedDestination}`);
                        }
                        else {
                            logger_1.logger.info(`No mapping found for library ${libraryIdRaw}; falling back to requested drive`);
                        }
                        try {
                            const candidateMappings = libraryDriveMapper.getMappingsForLibrary(libraryIdRaw);
                            libraryMappingDetails = candidateMappings.find((mapping) => {
                                const destination = mapping.destinationPath || mapping.drivePath;
                                return destination === resolvedTargetDrive;
                            }) || candidateMappings[0] || null;
                            if (libraryMappingDetails?.driveName) {
                                logger_1.logger.info(`Resolved mapped drive name: ${libraryMappingDetails.driveName}`);
                            }
                        }
                        catch (mappingError) {
                            logger_1.logger.warn(`Unable to fetch mapping details for library ${libraryIdRaw}`, mappingError);
                        }
                    }
                    if (!resolvedTargetDrive && seriesIdentifier) {
                        const preferred = smartSync.downloadManager.getPreferredDriveForSeries(seriesIdentifier);
                        if (preferred?.drivePath) {
                            resolvedTargetDrive = preferred.drivePath;
                            logger_1.logger.info(`Using preferred drive for series ${seriesIdentifier}: ${preferred.drivePath}`);
                        }
                    }
                    if (resolvedTargetDrive) {
                        try {
                            const driveInfo = await getDriveInfoCached(resolvedTargetDrive);
                            if (!driveInfo || !driveInfo.isMounted) {
                                logger_1.logger.warn(`Preferred drive ${resolvedTargetDrive} is not mounted. Skipping item ${itemId}.`);
                                results.push({ itemId, status: 'failed', error: `Preferred drive ${resolvedTargetDrive} is not mounted` });
                                continue;
                            }
                        }
                        catch (driveError) {
                            logger_1.logger.warn(`Unable to verify drive ${resolvedTargetDrive} for item ${itemId}`, driveError);
                        }
                    }
                    const normalizedLibraryId = libraryIdRaw ? String(libraryIdRaw) : undefined;
                    const normalizedLibraryName = normalizeString(item.library_name || item.LibraryName || item.CollectionName || item.ParentLibraryName || libraryMappingDetails?.libraryName);
                    const normalizedLibraryType = normalizeString(item.library_type || item.LibraryType || item.CollectionType || libraryMappingDetails?.libraryType || item.Type);
                    if (normalizedLibraryId) {
                        logger_1.logger.info(`Library association: ${normalizedLibraryName || 'Unknown'} (${normalizedLibraryId}) -> ${resolvedTargetDrive || '[unspecified drive]'}`);
                    }
                    if (!resolvedTargetDrive) {
                        logger_1.logger.error(`No target drive available for item ${itemId}. Provide targetDrive or configure mapping.`);
                        results.push({ itemId, status: 'failed', error: 'No target drive available for this content' });
                        continue;
                    }
                    // For movies and items with MediaSources, download directly
                    if (itemType === 'Movie') {
                        // If no MediaSources, try to get them
                        let mediaSource = item.MediaSources?.[0];
                        if (!mediaSource) {
                            try {
                                // Search for the item to get MediaSources
                                const searchResults = await emby1Client.searchContent(item.Name);
                                const itemWithMedia = searchResults.find((r) => r.Id === itemId);
                                mediaSource = itemWithMedia?.MediaSources?.[0];
                            }
                            catch (searchError) {
                                logger_1.logger.warn(`Could not fetch MediaSources for ${item.Name}`, searchError);
                            }
                        }
                        const jobId = await smartSync.downloadManager.addDownloadJob(itemId, item.Name, undefined, // No series name for movies
                        undefined, // No season number
                        undefined, // No episode number
                        mediaSource, resolvedTargetDrive, normalizedLibraryId, normalizedLibraryName, normalizedLibraryType);
                        results.push({ itemId, jobId, status: 'queued' });
                    }
                    // For seasons, we need to fetch individual episodes
                    else if (itemType === 'Season' && item.SeriesName) {
                        logger_1.logger.info(`Processing season: ${item.SeriesName} Season ${item.IndexNumber}`);
                        try {
                            // Search for all episodes of this series and filter by season
                            logger_1.logger.info(`Searching for episodes of ${item.SeriesName}`);
                            const searchQuery = `${item.SeriesName} S${String(item.IndexNumber).padStart(2, '0')}`;
                            const searchResults = await emby1Client.searchContent(searchQuery);
                            logger_1.logger.info(`Search returned ${searchResults.length} results`);
                            // Filter for episodes from this specific season
                            const episodes = searchResults.filter((r) => {
                                return r.Type === 'Episode' &&
                                    r.SeriesName === item.SeriesName &&
                                    r.ParentIndexNumber === item.IndexNumber;
                            });
                            logger_1.logger.info(`Found ${episodes.length} episodes for Season ${item.IndexNumber}`);
                            if (episodes.length === 0) {
                                // Try alternative search - just the series name
                                const altSearchResults = await emby1Client.searchContent(item.SeriesName);
                                const altEpisodes = altSearchResults.filter((r) => {
                                    return r.Type === 'Episode' &&
                                        r.SeriesName === item.SeriesName &&
                                        r.ParentIndexNumber === item.IndexNumber;
                                });
                                if (altEpisodes.length > 0) {
                                    episodes.push(...altEpisodes);
                                    logger_1.logger.info(`Alternative search found ${altEpisodes.length} episodes`);
                                }
                            }
                            if (episodes.length > 0) {
                                // Queue each episode for download
                                for (const episode of episodes) {
                                    logger_1.logger.info(`Queueing episode: ${episode.Name} (S${episode.ParentIndexNumber}E${episode.IndexNumber})`);
                                    // Try to get MediaSources if not present
                                    let mediaSource = episode.MediaSources?.[0];
                                    if (!mediaSource) {
                                        logger_1.logger.info(`No media source for episode ${episode.Name}, searching...`);
                                        try {
                                            // Search for this specific episode to get MediaSources
                                            const episodeSearch = await emby1Client.searchContent(episode.Name);
                                            const episodeWithMedia = episodeSearch.find((r) => r.Id === episode.Id);
                                            if (episodeWithMedia?.MediaSources?.[0]) {
                                                mediaSource = episodeWithMedia.MediaSources[0];
                                                logger_1.logger.info(`Found media source for ${episode.Name}`);
                                            }
                                        }
                                        catch (searchErr) {
                                            logger_1.logger.warn(`Could not fetch media source for ${episode.Name}`);
                                        }
                                    }
                                    const jobId = await smartSync.downloadManager.addDownloadJob(episode.Id, episode.Name, item.SeriesName, item.IndexNumber, episode.IndexNumber, mediaSource, resolvedTargetDrive, normalizedLibraryId, normalizedLibraryName, normalizedLibraryType, seriesIdentifier || episode.SeriesId || episode.series_id || item.SeriesId);
                                    results.push({ itemId: episode.Id, jobId, status: 'queued' });
                                }
                                logger_1.logger.info(`Successfully queued ${episodes.length} episodes for download`);
                            }
                            else {
                                logger_1.logger.warn(`No episodes found for ${item.SeriesName} Season ${item.IndexNumber}`);
                                results.push({ itemId, status: 'failed', error: 'No episodes found for this season' });
                            }
                        }
                        catch (error) {
                            logger_1.logger.error(`Failed to process season ${itemId}:`, error);
                            results.push({ itemId, status: 'failed', error: error.message || 'Failed to fetch episodes' });
                        }
                    }
                    // Individual episodes
                    else if (itemType === 'Episode') {
                        const seriesName = normalizeString(item.SeriesName) || normalizeString(item.series_name) || undefined;
                        const seriesIdNormalized = seriesIdentifier || item.SeriesId || item.series_id || undefined;
                        const seasonNumber = typeof item.ParentIndexNumber === 'number'
                            ? item.ParentIndexNumber
                            : typeof item.parent_index_number === 'number'
                                ? item.parent_index_number
                                : undefined;
                        const episodeNumber = typeof item.IndexNumber === 'number'
                            ? item.IndexNumber
                            : typeof item.index_number === 'number'
                                ? item.index_number
                                : undefined;
                        const seasonId = item.ParentId || item.parentId || item.seasonId || null;
                        logger_1.logger.info(`Processing episode: ${item.Name || item.item_name || itemId} (S${seasonNumber ?? '?'}E${episodeNumber ?? '?'})`);
                        let mediaSource = item.MediaSources?.[0];
                        if (!mediaSource && seasonId) {
                            try {
                                const seasonEpisodes = await emby1Client.getEpisodes(seasonId);
                                const matchedEpisode = seasonEpisodes.find((ep) => ep.Id === itemId || (typeof episodeNumber === 'number' && (ep.IndexNumber ?? ep.ParentIndexNumber) === episodeNumber));
                                if (matchedEpisode?.MediaSources?.[0]) {
                                    mediaSource = matchedEpisode.MediaSources[0];
                                    logger_1.logger.info(`Resolved media source via season lookup for episode ${itemId}`);
                                }
                            }
                            catch (episodeLookupError) {
                                logger_1.logger.warn(`Failed to resolve media source via season lookup for episode ${itemId}`, episodeLookupError);
                            }
                        }
                        if (!mediaSource) {
                            try {
                                const episodeSearch = await emby1Client.searchContent(item.Name || item.item_name || '');
                                const matchedEpisode = episodeSearch.find((ep) => ep.Id === itemId);
                                if (matchedEpisode?.MediaSources?.[0]) {
                                    mediaSource = matchedEpisode.MediaSources[0];
                                    logger_1.logger.info(`Resolved media source via search for episode ${itemId}`);
                                }
                            }
                            catch (searchErr) {
                                logger_1.logger.warn(`Could not resolve media source via search for episode ${itemId}`, searchErr);
                            }
                        }
                        try {
                            const jobId = await smartSync.downloadManager.addDownloadJob(itemId, item.Name || item.item_name || 'Episode', seriesName, seasonNumber, episodeNumber, mediaSource, resolvedTargetDrive, normalizedLibraryId, normalizedLibraryName, normalizedLibraryType, seriesIdNormalized);
                            results.push({ itemId, jobId, status: 'queued' });
                        }
                        catch (episodeQueueError) {
                            logger_1.logger.error(`Failed to queue episode ${itemId}`, episodeQueueError);
                            results.push({ itemId, status: 'failed', error: episodeQueueError.message || 'Failed to queue episode download' });
                        }
                    }
                    // For other types, try the sync plan as fallback
                    else {
                        try {
                            const syncPlan = await smartSync.createSyncPlan([itemId]);
                            for (const proxyItem of syncPlan.itemsToProxy) {
                                const jobId = await smartSync.downloadManager.addDownloadJob(proxyItem.Id, proxyItem.Name, proxyItem.SeriesName, proxyItem.IndexNumber, proxyItem.IndexNumber, proxyItem.MediaSources?.[0], resolvedTargetDrive, normalizedLibraryId, normalizedLibraryName, normalizedLibraryType, seriesIdentifier || proxyItem.SeriesId || proxyItem.series_id || item.SeriesId);
                                results.push({ itemId: proxyItem.Id, jobId, status: 'queued' });
                            }
                            if (syncPlan.itemsToProxy.length === 0) {
                                results.push({ itemId, status: 'skipped', reason: 'Already exists or conflict' });
                            }
                        }
                        catch (syncError) {
                            logger_1.logger.error(`Sync plan failed for ${itemId}, attempting direct download:`, syncError);
                            // Try direct download as last resort
                            const jobId = await smartSync.downloadManager.addDownloadJob(itemId, item.Name || 'Unknown', item.SeriesName, item.IndexNumber, undefined, undefined, // No media source, will be fetched by download manager
                            resolvedTargetDrive, normalizedLibraryId, normalizedLibraryName, normalizedLibraryType, seriesIdentifier || item.SeriesId || item.series_id || itemId);
                            results.push({ itemId, jobId, status: 'queued' });
                        }
                    }
                }
                catch (error) {
                    logger_1.logger.error(`Failed to queue item ${item.Id || item.id}:`, error);
                    results.push({ itemId: item.Id || item.id, error: error.message || 'Unknown error', status: 'failed' });
                }
            }
            res.json({
                message: `Queued ${results.filter(r => r.status === 'queued').length} of ${items.length} items`,
                results
            });
        }
        catch (error) {
            logger_1.logger.error('Batch download error', error);
            res.status(500).json({ error: 'Failed to process batch download' });
        }
    });
    router.post('/movies/download', authMiddleware, async (req, res) => {
        try {
            const { movies, targetDrive } = req.body;
            if (!Array.isArray(movies) || movies.length === 0) {
                return res.status(400).json({ error: 'Movies array is required' });
            }
            logger_1.logger.info(`Queueing ${movies.length} movies for download to drive: ${targetDrive || 'default'}`);
            const LibraryDriveMapper = require('../services/library-drive-mapper').LibraryDriveMapper;
            const libraryDriveMapper = new LibraryDriveMapper(db, smartSync.downloadManager.getDriveManager());
            const normalizeString = (value) => {
                if (typeof value === 'string') {
                    const trimmed = value.trim();
                    return trimmed.length > 0 ? trimmed : undefined;
                }
                if (value === undefined || value === null) {
                    return undefined;
                }
                const str = String(value).trim();
                return str.length > 0 ? str : undefined;
            };
            const downloadJobs = [];
            for (const movieId of movies) {
                try {
                    // Get movie details from cached data (avoid CDN limitation)
                    const cachedMovie = db.getDB().prepare(`
            SELECT emby1_item_id, name, metadata 
            FROM latest_movies_cache 
            WHERE emby1_item_id = ?
          `).get(movieId);
                    if (!cachedMovie) {
                        logger_1.logger.warn(`Movie not found in cache: ${movieId}`);
                        continue;
                    }
                    // Parse the cached metadata
                    const movieData = JSON.parse(cachedMovie.metadata);
                    if (!movieData || movieData.Type !== 'Movie') {
                        logger_1.logger.warn(`Invalid movie data for ID: ${movieId}`);
                        continue;
                    }
                    if (!movieData.MediaSources || movieData.MediaSources.length === 0) {
                        logger_1.logger.warn(`No media sources found for movie: ${movieData.Name}`);
                        continue;
                    }
                    logger_1.logger.info(`Found cached movie: ${movieData.Name} with ${movieData.MediaSources.length} media source(s)`);
                    const libraryIdRaw = movieData.LibraryId || movieData.library_id || movieData.ParentLibraryId || movieData.CollectionId || null;
                    let resolvedTargetDrive = typeof targetDrive === 'string' && targetDrive.trim().length > 0 ? targetDrive.trim() : '';
                    let libraryMappingDetails = null;
                    if (libraryIdRaw && !resolvedTargetDrive) {
                        const mappedDestination = libraryDriveMapper.resolveDestinationForLibrary(libraryIdRaw);
                        if (mappedDestination) {
                            resolvedTargetDrive = mappedDestination;
                            logger_1.logger.info(`Using mapped destination for movie library ${libraryIdRaw}: ${mappedDestination}`);
                        }
                        try {
                            const candidateMappings = libraryDriveMapper.getMappingsForLibrary(libraryIdRaw);
                            libraryMappingDetails = candidateMappings.find((mapping) => {
                                const destination = mapping.destinationPath || mapping.drivePath;
                                return destination === resolvedTargetDrive;
                            }) || candidateMappings[0] || null;
                        }
                        catch (mappingError) {
                            logger_1.logger.warn(`Unable to read mapping details for library ${libraryIdRaw}`, mappingError);
                        }
                    }
                    const normalizedLibraryId = libraryIdRaw ? String(libraryIdRaw) : undefined;
                    const normalizedLibraryName = normalizeString(movieData.LibraryName || movieData.library_name || movieData.CollectionName || libraryMappingDetails?.libraryName);
                    const normalizedLibraryType = normalizeString(movieData.LibraryType || movieData.library_type || movieData.CollectionType || libraryMappingDetails?.libraryType || movieData.Type);
                    if (normalizedLibraryId) {
                        logger_1.logger.info(`Movie library association: ${normalizedLibraryName || 'Unknown'} (${normalizedLibraryId}) -> ${resolvedTargetDrive || '[default drive]'}`);
                    }
                    // Add to download queue using SmartSyncService
                    const jobId = await smartSync.downloadManager.addDownloadJob(movieData.Id, movieData.Name, undefined, // seriesName - not applicable for movies
                    undefined, // seasonNumber - not applicable for movies  
                    undefined, // episodeNumber - not applicable for movies
                    movieData.MediaSources[0], // Use first media source
                    resolvedTargetDrive || undefined, normalizedLibraryId, normalizedLibraryName, normalizedLibraryType);
                    downloadJobs.push(jobId);
                    logger_1.logger.info(`Successfully queued movie for download: ${movieData.Name} (Job ID: ${jobId})`);
                }
                catch (error) {
                    logger_1.logger.error(`Failed to queue movie ${movieId} for download:`, error);
                }
            }
            logger_1.logger.info(`Successfully queued ${downloadJobs.length} out of ${movies.length} movies for download`);
            res.json({
                success: true,
                message: `Queued ${downloadJobs.length} movies for download`,
                jobIds: downloadJobs
            });
        }
        catch (error) {
            logger_1.logger.error('Failed to queue movies for download', error);
            res.status(500).json({ error: 'Failed to queue movies for download' });
        }
    });
    // Movie image proxy endpoint
    router.get('/movies/image/:itemId/:imageType?', async (req, res) => {
        try {
            const { itemId, imageType = 'Primary' } = req.params;
            const { width, height, quality = '90' } = req.query;
            logger_1.logger.info(`Proxying movie image: ${itemId} (${imageType})`);
            // Build image URL with optional parameters
            let imageUrl = `${process.env.EMBY1_URL}/Items/${itemId}/Images/${imageType}`;
            const params = new URLSearchParams();
            if (width)
                params.append('maxWidth', width);
            if (height)
                params.append('maxHeight', height);
            params.append('quality', quality);
            params.append('api_key', process.env.EMBY1_API_KEY);
            if (params.toString()) {
                imageUrl += `?${params.toString()}`;
            }
            logger_1.logger.debug(`Fetching image from: ${imageUrl}`);
            // Fetch image from Emby 1
            const response = await axios_1.default.get(imageUrl, {
                responseType: 'stream',
                timeout: 10000,
                headers: {
                    'Accept': 'image/*',
                }
            });
            // Set appropriate headers
            res.set({
                'Content-Type': response.headers['content-type'] || 'image/jpeg',
                'Content-Length': response.headers['content-length'],
                'Cache-Control': 'public, max-age=3600', // Cache for 1 hour
                'ETag': response.headers.etag,
            });
            // Pipe the image stream to response
            response.data.pipe(res);
        }
        catch (error) {
            logger_1.logger.error('Failed to proxy movie image:', error);
            if (axios_1.default.isAxiosError(error)) {
                if (error.response?.status === 404) {
                    return res.status(404).json({ error: 'Image not found' });
                }
            }
            res.status(500).json({ error: 'Failed to fetch movie image' });
        }
    });
    // Mount Wizard endpoints - Simplified approach
    router.get('/mount-wizard/remotes', authMiddleware, async (_req, res) => {
        try {
            const simpleMountWizard = require('../services/simple-mount-wizard').default;
            const remotes = await simpleMountWizard.listAvailableRemotes();
            res.json(remotes);
        }
        catch (error) {
            logger_1.logger.error('Failed to list remotes', error);
            res.status(500).json({ error: 'Failed to list remotes' });
        }
    });
    router.post('/mount-wizard/mount-existing', authMiddleware, async (req, res) => {
        try {
            const { remoteName, displayName } = req.body;
            if (!remoteName || !displayName) {
                return res.status(400).json({ error: 'Remote name and display name are required' });
            }
            const simpleMountWizard = require('../services/simple-mount-wizard').default;
            const result = await simpleMountWizard.mountExistingRemote(remoteName, displayName);
            res.json(result);
        }
        catch (error) {
            logger_1.logger.error('Failed to mount drive', error);
            res.status(500).json({
                success: false,
                message: 'Failed to mount drive'
            });
        }
    });
    router.post('/mount-wizard/google', authMiddleware, async (req, res) => {
        try {
            const { name, useExisting, existingRemote, useToken, authToken, useTokenAuth, token, clientId, clientSecret } = req.body;
            if (!name) {
                return res.status(400).json({ error: 'Drive name is required' });
            }
            // If user provides a token, use the easy mount approach
            const tokenProvided = (useToken || useTokenAuth) && (authToken || token);
            if (tokenProvided) {
                const easyGoogleDrive = require('../services/easy-google-drive').default;
                const result = await easyGoogleDrive.quickMount(name, authToken || token, clientId, clientSecret);
                return res.json(result);
            }
            const simpleMountWizard = require('../services/simple-mount-wizard').default;
            if (useExisting && existingRemote) {
                // Mount an existing configured remote
                const result = await simpleMountWizard.mountExistingRemote(existingRemote, name);
                return res.json(result);
            }
            // Try the original wizard approach for new configs
            const mountWizard = require('../services/mount-wizard-service').default;
            const result = await mountWizard.mountGoogleDrive({
                name,
                useDefaultCredentials: true
            });
            res.json(result);
        }
        catch (error) {
            logger_1.logger.error('Failed to mount Google Drive', error);
            res.status(500).json({
                success: false,
                message: 'Failed to mount Google Drive'
            });
        }
    });
    // Get Google Drive auth instructions
    router.get('/mount-wizard/google-auth-instructions', authMiddleware, async (_req, res) => {
        try {
            const easyGoogleDrive = require('../services/easy-google-drive').default;
            const instructions = easyGoogleDrive.getManualInstructions();
            res.json({ instructions });
        }
        catch (error) {
            logger_1.logger.error('Failed to get instructions', error);
            res.status(500).json({ error: 'Failed to get instructions' });
        }
    });
    router.post('/mount-wizard/s3', authMiddleware, async (req, res) => {
        try {
            const { name, provider, accessKey, secretKey, endpoint, bucket } = req.body;
            if (!name || !provider || !accessKey || !secretKey || !bucket) {
                return res.status(400).json({ error: 'Required fields are missing' });
            }
            const mountWizard = require('../services/mount-wizard-service').default;
            const result = await mountWizard.mountS3Storage({
                name,
                provider,
                accessKey,
                secretKey,
                endpoint,
                bucket
            });
            res.json(result);
        }
        catch (error) {
            logger_1.logger.error('Failed to mount S3 storage', error);
            res.status(500).json({
                success: false,
                message: 'Failed to mount S3 storage'
            });
        }
    });
    router.post('/mount-wizard/azure', authMiddleware, async (req, res) => {
        try {
            const { name, accountName, accountKey, container } = req.body;
            if (!name || !accountName || !accountKey || !container) {
                return res.status(400).json({ error: 'Required fields are missing' });
            }
            const mountWizard = require('../services/mount-wizard-service').default;
            const result = await mountWizard.mountAzureStorage({
                name,
                accountName,
                accountKey,
                container
            });
            res.json(result);
        }
        catch (error) {
            logger_1.logger.error('Failed to mount Azure storage', error);
            res.status(500).json({
                success: false,
                message: 'Failed to mount Azure storage'
            });
        }
    });
    router.post('/mount-wizard/smb', authMiddleware, async (req, res) => {
        try {
            const { name, share, username, password, domain } = req.body;
            if (!name || !share) {
                return res.status(400).json({ error: 'Name and share path are required' });
            }
            const mountWizard = require('../services/mount-wizard-service').default;
            const result = await mountWizard.mountSmbShare({
                name,
                share,
                username,
                password,
                domain
            });
            res.json(result);
        }
        catch (error) {
            logger_1.logger.error('Failed to mount SMB share', error);
            res.status(500).json({
                success: false,
                message: 'Failed to mount SMB share'
            });
        }
    });
    router.get('/mount-wizard/list', authMiddleware, async (_req, res) => {
        try {
            const mountWizard = require('../services/mount-wizard-service').default;
            const mounts = await mountWizard.listMounts();
            res.json(mounts);
        }
        catch (error) {
            logger_1.logger.error('Failed to list mounts', error);
            res.status(500).json({ error: 'Failed to list mounts' });
        }
    });
    router.delete('/mount-wizard/unmount/:name', authMiddleware, async (req, res) => {
        try {
            const { name } = req.params;
            if (!name) {
                return res.status(400).json({ error: 'Mount name is required' });
            }
            const mountWizard = require('../services/mount-wizard-service').default;
            const result = await mountWizard.unmount(name);
            if (result.success) {
                const normalized = name.toLowerCase().trim();
                const safeName = normalized.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
                const nameAlpha = normalized.replace(/[^a-z0-9]/g, '');
                const trimmedAlpha = nameAlpha.replace(/google|drive|storage|mount|explorer/g, '');
                const nameTokens = normalized.split(/[^a-z0-9]+/).filter(Boolean);
                const essentialTokens = nameTokens.filter(token => !['google', 'drive', 'storage', 'mount', 'explorer'].includes(token));
                const matchesValue = (value) => {
                    if (!value)
                        return false;
                    const lower = value.toLowerCase();
                    if (lower.includes(safeName))
                        return true;
                    const valueAlpha = lower.replace(/[^a-z0-9]/g, '');
                    if (valueAlpha && (valueAlpha.includes(nameAlpha) || nameAlpha.includes(valueAlpha)))
                        return true;
                    if (trimmedAlpha && valueAlpha.includes(trimmedAlpha))
                        return true;
                    const valueTokens = lower.split(/[^a-z0-9]+/).filter(Boolean);
                    const valueTokenSet = new Set(valueTokens);
                    if (essentialTokens.length > 0 && essentialTokens.every(token => valueTokenSet.has(token))) {
                        return true;
                    }
                    const altTokens = new Set();
                    for (const token of nameTokens) {
                        altTokens.add(token);
                        if (token === 'google')
                            altTokens.add('gdrive');
                        if (token === 'gdrive')
                            altTokens.add('google');
                        if (token === 'drive')
                            altTokens.add('gdrive');
                    }
                    if (Array.from(altTokens).some(token => valueTokenSet.has(token))) {
                        return true;
                    }
                    return false;
                };
                try {
                    const { stdout: remotesStdout } = await execAsync('rclone listremotes', { timeout: 5000 });
                    const remotes = remotesStdout
                        .split('\n')
                        .map(r => r.replace(':', '').trim())
                        .filter(Boolean);
                    for (const remoteName of remotes) {
                        if (matchesValue(remoteName)) {
                            try {
                                await execAsync(`rclone config delete "${remoteName}"`, { timeout: 5000 });
                                logger_1.logger.info(`Removed rclone remote ${remoteName} during unmount of ${name}`);
                            }
                            catch (deleteError) {
                                const stderr = deleteError?.stderr || '';
                                if (stderr && !/not found|doesn't exist|isn't configured/i.test(stderr)) {
                                    logger_1.logger.warn(`Failed to delete rclone remote ${remoteName}: ${stderr.trim()}`);
                                }
                            }
                        }
                    }
                }
                catch (remoteListError) {
                    logger_1.logger.warn('Unable to enumerate rclone remotes during unmount cleanup', remoteListError);
                }
                try {
                    const database = db.getDB();
                    database.exec(`CREATE TABLE IF NOT EXISTS file_explorer_mounts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            type TEXT NOT NULL,
            remote_name TEXT NOT NULL,
            mount_path TEXT NOT NULL,
            status TEXT DEFAULT 'unmounted',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            last_checked DATETIME
          )`);
                    database.prepare('DELETE FROM file_explorer_mounts WHERE LOWER(name) = LOWER(?) OR remote_name LIKE ? OR mount_path LIKE ?')
                        .run(name, `%${safeName}%`, `%${safeName}`);
                }
                catch (dbError) {
                    logger_1.logger.warn('Failed to remove mount metadata from database', dbError);
                }
                try {
                    const { stdout: mountStdout } = await execAsync('mount | grep "/mnt/file-explorer" || true', { timeout: 5000 });
                    const mountLines = mountStdout.split('\n').filter(Boolean);
                    const candidatePaths = new Set();
                    for (const line of mountLines) {
                        const pathMatch = line.match(/on\s+(\/mnt\/[\w@.+-]+)\s+type/);
                        if (pathMatch) {
                            const mountPath = pathMatch[1];
                            const base = path_1.default.basename(mountPath);
                            if (matchesValue(base)) {
                                candidatePaths.add(mountPath);
                            }
                        }
                    }
                    try {
                        const entries = await fs_1.default.promises.readdir('/mnt');
                        for (const entry of entries) {
                            if (!entry.startsWith('file-explorer'))
                                continue;
                            if (matchesValue(entry)) {
                                candidatePaths.add(path_1.default.join('/mnt', entry));
                            }
                        }
                    }
                    catch (dirError) {
                        logger_1.logger.warn('Failed to inspect /mnt for stale mount directories', dirError);
                    }
                    for (const mountPath of candidatePaths) {
                        try {
                            await execAsync(`fusermount -u "${mountPath}" 2>/dev/null || umount "${mountPath}" 2>/dev/null || true`, { timeout: 5000 });
                        }
                        catch (unmountError) {
                            logger_1.logger.warn(`Unmount helper failed for ${mountPath}:`, unmountError);
                        }
                        try {
                            await execAsync(`rm -rf "${mountPath}"`, { timeout: 5000 });
                            logger_1.logger.info(`Removed mount directory ${mountPath}`);
                        }
                        catch (rmError) {
                            logger_1.logger.warn(`Failed to remove mount directory ${mountPath}`, rmError);
                        }
                    }
                }
                catch (cleanupError) {
                    logger_1.logger.warn('Failed to perform mount path cleanup', cleanupError);
                }
                try {
                    await fileTransferService.refreshMounts();
                }
                catch (refreshError) {
                    logger_1.logger.warn('Failed to refresh mounts after unmount', refreshError);
                }
            }
            res.json(result);
        }
        catch (error) {
            logger_1.logger.error('Failed to unmount drive', error);
            res.status(500).json({
                success: false,
                message: 'Failed to unmount drive'
            });
        }
    });
    // Mount drives sub-router
    const createDrivesRouter = require('./drives').default;
    const drivesRouter = createDrivesRouter(authMiddleware);
    router.use('/drives', drivesRouter);
    return router;
}
//# sourceMappingURL=api.js.map
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SmartSyncService = void 0;
const emby_client_1 = require("./emby-client");
const logger_1 = require("../utils/logger");
const download_manager_1 = require("./download-manager");
class SmartSyncService {
    emby1;
    emby2;
    db;
    downloadManager;
    constructor(emby1Url, emby1ApiKey, emby2Url, emby2ApiKey, db) {
        this.emby1 = new emby_client_1.EmbyClient(emby1Url, emby1ApiKey);
        this.emby2 = new emby_client_1.EmbyClient(emby2Url, emby2ApiKey);
        this.db = db;
        this.downloadManager = new download_manager_1.DownloadManager(db, emby1Url, emby1ApiKey);
    }
    /**
     * Check if content exists on Emby 2 and create a sync plan
     */
    async createSyncPlan(itemsToSync) {
        logger_1.logger.info(`Creating sync plan for ${itemsToSync.length} items: ${itemsToSync.join(', ')}`);
        const plan = {
            itemsToProxy: [],
            itemsToSkip: [],
            conflicts: []
        };
        // First, expand series and seasons to get all episodes
        const allItems = [];
        for (const itemId of itemsToSync) {
            try {
                // First, try to get episodes directly (in case it's a season)
                try {
                    const episodes = await this.emby1.getEpisodes(itemId);
                    if (episodes && episodes.length > 0) {
                        logger_1.logger.info(`Found ${episodes.length} episodes for what appears to be a season (ID: ${itemId})`);
                        // Try to get season info, but if it fails (CDN issue), use episode data
                        let seasonNumber;
                        let seriesName;
                        try {
                            const seasonItem = await this.emby1.getItem(itemId);
                            seasonNumber = seasonItem.IndexNumber;
                            seriesName = seasonItem.SeriesName;
                            logger_1.logger.info(`Got season info: Season ${seasonNumber} of ${seriesName}`);
                        }
                        catch (seasonError) {
                            // CDN doesn't support getting item by ID, extract from episodes
                            logger_1.logger.info(`Could not fetch season item directly (CDN limitation), extracting info from episodes`);
                            if (episodes.length > 0) {
                                seasonNumber = episodes[0].ParentIndexNumber;
                                seriesName = episodes[0].SeriesName;
                                logger_1.logger.info(`Extracted from episodes: Season ${seasonNumber} of ${seriesName}`);
                            }
                        }
                        // Make sure episodes have season number
                        const episodesWithSeason = episodes.map(ep => ({
                            ...ep,
                            ParentIndexNumber: seasonNumber || ep.ParentIndexNumber,
                            SeriesName: seriesName || ep.SeriesName
                        }));
                        logger_1.logger.info(`Processing ${episodesWithSeason.length} episodes from Season ${seasonNumber} of ${seriesName}`);
                        allItems.push(...episodesWithSeason);
                        continue;
                    }
                }
                catch (seasonError) {
                    // Not a season, continue to check if it's a series or individual item
                    logger_1.logger.info(`Item ${itemId} is not a season, checking if it's a series or episode`);
                }
                // Try to get item details from Emby 1
                const emby1Item = await this.emby1.getItem(itemId);
                if (emby1Item.Type === 'Series') {
                    // Get all episodes for the series
                    logger_1.logger.info(`Processing series ${emby1Item.Name}`);
                    const seasons = await this.emby1.getSeasons(itemId);
                    for (const season of seasons) {
                        const episodes = await this.emby1.getEpisodes(season.Id);
                        logger_1.logger.info(`Found ${episodes.length} episodes in ${season.Name} (Season ${season.IndexNumber})`);
                        // Make sure episodes have season number
                        const episodesWithSeason = episodes.map(ep => ({
                            ...ep,
                            ParentIndexNumber: season.IndexNumber,
                            SeriesName: emby1Item.Name
                        }));
                        allItems.push(...episodesWithSeason);
                    }
                }
                else {
                    // Individual episode or movie
                    logger_1.logger.info(`Adding individual item ${emby1Item.Name}`);
                    allItems.push(emby1Item);
                }
            }
            catch (error) {
                logger_1.logger.error(`Failed to process item ${itemId}:`, error);
            }
        }
        logger_1.logger.info(`Expanded to ${allItems.length} total items to sync`);
        logger_1.logger.info(`Items breakdown:`, allItems.map(item => ({
            Name: item.Name,
            Type: item.Type,
            SeriesName: item.SeriesName,
            SeasonNumber: item.ParentIndexNumber,
            EpisodeNumber: item.IndexNumber,
            Id: item.Id
        })));
        // Now check each individual item for conflicts
        for (const item of allItems) {
            try {
                logger_1.logger.info(`Checking if "${item.Name}" (Type: ${item.Type}, Season: ${item.ParentIndexNumber}, Episode: ${item.IndexNumber}) exists on Emby 2...`);
                // Check if this content exists on Emby 2
                const existingItem = await this.findOnEmby2(item);
                if (existingItem) {
                    // Content already exists on Emby 2
                    logger_1.logger.warn(`SKIPPING: "${item.Name}" already exists on Emby 2 (ID: ${existingItem.Id})`);
                    plan.conflicts.push({
                        item: item,
                        existsOnEmby2: true,
                        emby2Item: existingItem,
                        recommendation: 'skip'
                    });
                    plan.itemsToSkip.push(item);
                }
                else {
                    // Content doesn't exist on Emby 2, safe to proxy
                    logger_1.logger.info(`WILL DOWNLOAD: "${item.Name}" does not exist on Emby 2`);
                    plan.itemsToProxy.push(item);
                }
            }
            catch (error) {
                logger_1.logger.error(`Failed to check item ${item.Name}:`, error);
            }
        }
        // Log final summary
        logger_1.logger.info('==== SYNC PLAN SUMMARY ====');
        logger_1.logger.info(`Total items processed: ${allItems.length}`);
        logger_1.logger.info(`Items to download: ${plan.itemsToProxy.length}`);
        logger_1.logger.info(`Items to skip (already on Emby 2): ${plan.itemsToSkip.length}`);
        if (plan.itemsToProxy.length > 0) {
            logger_1.logger.info('Items that WILL be downloaded:');
            plan.itemsToProxy.forEach(item => {
                logger_1.logger.info(`  - ${item.Name} (S${item.ParentIndexNumber}E${item.IndexNumber})`);
            });
        }
        if (plan.itemsToSkip.length > 0) {
            logger_1.logger.info('Items that will be SKIPPED:');
            plan.itemsToSkip.forEach(item => {
                logger_1.logger.info(`  - ${item.Name} (S${item.ParentIndexNumber}E${item.IndexNumber})`);
            });
        }
        logger_1.logger.info('============================');
        return plan;
    }
    /**
     * Find matching content on Emby 2
     */
    async findOnEmby2(item) {
        try {
            logger_1.logger.info(`[findOnEmby2] Searching for "${item.Name}" (Type: ${item.Type}) on Emby 2...`);
            // Search by name and type
            const searchResults = await this.emby2.searchContent(item.Name);
            logger_1.logger.info(`[findOnEmby2] Search returned ${searchResults.length} results for "${item.Name}"`);
            // For series/seasons, we need exact matching
            if (item.Type === 'Series') {
                return searchResults.find(result => result.Type === 'Series' &&
                    result.Name === item.Name &&
                    result.ProductionYear === item.ProductionYear) || null;
            }
            if (item.Type === 'Season') {
                // First find the parent series
                const parentSeries = await this.findSeriesOnEmby2(item.SeriesName || '');
                if (!parentSeries) {
                    logger_1.logger.info(`Series ${item.SeriesName} not found on Emby 2`);
                    return null;
                }
                // Then check for the specific season
                const seasons = await this.emby2.getSeasons(parentSeries.Id);
                const matchingSeason = seasons.find(season => season.IndexNumber === item.IndexNumber);
                if (!matchingSeason) {
                    logger_1.logger.info(`Season ${item.IndexNumber} of ${item.SeriesName} not found on Emby 2 (series has seasons: ${seasons.map(s => s.IndexNumber).join(', ')})`);
                }
                else {
                    logger_1.logger.info(`Season ${item.IndexNumber} of ${item.SeriesName} found on Emby 2`);
                }
                return matchingSeason || null;
            }
            if (item.Type === 'Movie') {
                return searchResults.find(result => result.Type === 'Movie' &&
                    result.Name === item.Name &&
                    result.ProductionYear === item.ProductionYear) || null;
            }
            if (item.Type === 'Episode') {
                logger_1.logger.info(`[findOnEmby2] Checking episode: "${item.Name}" S${item.ParentIndexNumber}E${item.IndexNumber} from series "${item.SeriesName}"`);
                // For episodes, we need to check if the specific season AND episode exist
                const parentSeries = await this.findSeriesOnEmby2(item.SeriesName || '');
                if (!parentSeries) {
                    logger_1.logger.info(`[findOnEmby2] Series "${item.SeriesName}" NOT FOUND on Emby 2 - episode is missing`);
                    return null;
                }
                logger_1.logger.info(`[findOnEmby2] Series "${item.SeriesName}" found on Emby 2 (ID: ${parentSeries.Id})`);
                // Check if the specific season exists
                const seasons = await this.emby2.getSeasons(parentSeries.Id);
                logger_1.logger.info(`[findOnEmby2] Series has ${seasons.length} seasons on Emby 2: ${seasons.map(s => s.IndexNumber).join(', ')}`);
                const matchingSeason = seasons.find(season => season.IndexNumber === item.ParentIndexNumber);
                if (!matchingSeason) {
                    logger_1.logger.info(`[findOnEmby2] Season ${item.ParentIndexNumber} NOT FOUND on Emby 2 - episode is missing`);
                    logger_1.logger.info(`[findOnEmby2] Available seasons: ${seasons.map(s => `S${s.IndexNumber}`).join(', ')}`);
                    return null;
                }
                logger_1.logger.info(`[findOnEmby2] Season ${item.ParentIndexNumber} found on Emby 2 (ID: ${matchingSeason.Id})`);
                // Season exists, check for the specific episode
                const episodes = await this.emby2.getEpisodes(matchingSeason.Id);
                logger_1.logger.info(`[findOnEmby2] Season ${item.ParentIndexNumber} has ${episodes.length} episodes on Emby 2`);
                const matchingEpisode = episodes.find(ep => ep.IndexNumber === item.IndexNumber);
                if (!matchingEpisode) {
                    logger_1.logger.info(`[findOnEmby2] Episode ${item.IndexNumber} NOT FOUND in season ${item.ParentIndexNumber} on Emby 2 - episode is missing`);
                    logger_1.logger.info(`[findOnEmby2] Available episodes in season: ${episodes.map(e => `E${e.IndexNumber}`).join(', ')}`);
                }
                else {
                    logger_1.logger.info(`[findOnEmby2] Episode ${item.Name} FOUND on Emby 2 (ID: ${matchingEpisode.Id}) - will skip`);
                }
                return matchingEpisode || null;
            }
            return null;
        }
        catch (error) {
            logger_1.logger.error('Error searching Emby 2:', error);
            return null;
        }
    }
    /**
     * Find a series on Emby 2 by name
     */
    async findSeriesOnEmby2(seriesName) {
        if (!seriesName)
            return null;
        try {
            const searchResults = await this.emby2.searchContent(seriesName);
            return searchResults.find(result => result.Type === 'Series' &&
                result.Name === seriesName) || null;
        }
        catch (error) {
            logger_1.logger.error('Error finding series on Emby 2:', error);
            return null;
        }
    }
    /**
     * Execute the sync plan - download content for non-duplicate items
     */
    async executeSyncPlan(plan, targetDrive) {
        logger_1.logger.info('==== EXECUTING SYNC PLAN ====');
        logger_1.logger.info(`Items to download: ${plan.itemsToProxy.length}`);
        logger_1.logger.info(`Items to skip: ${plan.itemsToSkip.length}`);
        logger_1.logger.info(`Target drive: ${targetDrive || 'auto-detect'}`);
        if (plan.itemsToProxy.length === 0) {
            logger_1.logger.warn('NO ITEMS TO DOWNLOAD - All items already exist on Emby 2 or were skipped');
            logger_1.logger.info('Skipped items:', plan.itemsToSkip.map(i => `${i.Name} (S${i.ParentIndexNumber}E${i.IndexNumber})`));
            return;
        }
        logger_1.logger.info(`Items to download:`, plan.itemsToProxy.map(i => `${i.Name} (${i.Id})`));
        // Test network drive first
        const isDriveReady = await this.downloadManager.testNetworkDrive();
        logger_1.logger.info(`Network drive test result: ${isDriveReady}`);
        if (!isDriveReady) {
            throw new Error('Network drive is not accessible. Please check mount point at /mnt/emby-realitytv');
        }
        // Use specified library or ensure proxy library exists
        const targetLibraryId = plan.targetLibraryId || await this.ensureProxyLibrary();
        // Store target library info for later use
        logger_1.logger.info(`Using target library: ${targetLibraryId}`);
        for (const item of plan.itemsToProxy) {
            try {
                // Add download job for each episode
                const mediaSource = item.MediaSources && item.MediaSources.length > 0 ? item.MediaSources[0] : null;
                const libraryId = item.LibraryId || item.library_id || item.ParentLibraryId || item.CollectionId || undefined;
                const libraryName = item.LibraryName || item.library_name || item.CollectionName || item.SeriesName || item.Name;
                const libraryType = item.LibraryType || item.library_type || item.CollectionType || item.Type;
                const jobId = await this.downloadManager.addDownloadJob(item.Id, item.Name, item.SeriesName, item.ParentIndexNumber, // Season number
                item.IndexNumber, // Episode number
                mediaSource, // Pass media source if available
                targetDrive, // Pass selected drive
                libraryId ? String(libraryId) : undefined, typeof libraryName === 'string' ? libraryName : undefined, typeof libraryType === 'string' ? libraryType : undefined, item.SeriesId || item.series_id || item.SeriesId);
                // Store in database as synced (but download pending)
                this.db.upsertSyncedContent({
                    emby1_item_id: item.Id,
                    name: item.Name,
                    type: item.Type,
                    metadata: JSON.stringify({
                        path: item.Path,
                        year: item.ProductionYear,
                        seriesName: item.SeriesName,
                        seasonName: item.SeasonName,
                        indexNumber: item.IndexNumber,
                        targetLibraryId: targetLibraryId,
                        targetLibraryName: plan.targetLibraryName,
                        downloadJobId: jobId
                    }),
                    is_synced: false, // Will be true when download completes
                    is_enabled: true
                });
                logger_1.logger.info(`Queued download for: ${item.Name} (${item.Type}) - Job ID: ${jobId}`);
            }
            catch (error) {
                logger_1.logger.error(`Failed to queue download for ${item.Name}:`, error);
            }
        }
    }
    /**
     * Ensure the proxy library exists on Emby 2
     */
    async ensureProxyLibrary() {
        try {
            const libraries = await this.emby2.getLibraries();
            const proxyLibrary = libraries.find(lib => lib.Name === 'EmbyConnect Proxy');
            if (!proxyLibrary) {
                logger_1.logger.info('Creating EmbyConnect Proxy library on Emby 2...');
                await this.emby2.createVirtualFolder('EmbyConnect Proxy', 'mixed', []);
            }
        }
        catch (error) {
            logger_1.logger.error('Failed to ensure proxy library:', error);
        }
    }
    /**
     * Stream content from Emby 1 through our proxy
     */
    async proxyStream(itemId) {
        // Get the direct stream URL from Emby 1
        const item = await this.emby1.getItem(itemId);
        if (item.MediaSources && item.MediaSources.length > 0) {
            return this.emby1.getStreamUrl(itemId, item.MediaSources[0].Id);
        }
        throw new Error('No media sources available for this item');
    }
    /**
     * Get metadata for proxied content
     */
    async getProxyMetadata(itemId) {
        return await this.emby1.getItem(itemId);
    }
    /**
     * Get download statistics
     */
    getDownloadStats() {
        return this.downloadManager.getDownloadStats();
    }
    /**
     * Get download job history
     */
    getDownloadHistory(limit = 50) {
        return this.downloadManager.getJobHistory(limit);
    }
    /**
     * Get active downloads
     */
    getActiveDownloads() {
        return this.downloadManager.getActiveDownloads();
    }
    /**
     * Cancel a download
     */
    async cancelDownload(jobId) {
        return this.downloadManager.cancelDownload(jobId);
    }
    /**
     * Retry failed downloads
     */
    async retryFailedDownloads() {
        return this.downloadManager.retryFailedJobs();
    }
    /**
     * Retry a single download
     */
    async retrySingleDownload(jobId) {
        return this.downloadManager.retrySingleJob(jobId);
    }
}
exports.SmartSyncService = SmartSyncService;
//# sourceMappingURL=smart-sync.js.map
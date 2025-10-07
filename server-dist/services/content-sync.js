"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ContentSyncService = void 0;
const emby_client_1 = require("./emby-client");
const logger_1 = require("../utils/logger");
const node_cron_1 = __importDefault(require("node-cron"));
class ContentSyncService {
    emby1;
    emby2;
    db;
    syncTask = null;
    isSyncing = false;
    isDiscovering = false;
    constructor(emby1Url, emby1ApiKey, emby2Url, emby2ApiKey, db) {
        this.emby1 = new emby_client_1.EmbyClient(emby1Url, emby1ApiKey);
        this.emby2 = new emby_client_1.EmbyClient(emby2Url, emby2ApiKey);
        this.db = db;
    }
    async initialize() {
        logger_1.logger.info('Initializing Content Sync Service...');
        const [emby1Connected, emby2Connected] = await Promise.all([
            this.emby1.testConnection(),
            this.emby2.testConnection()
        ]);
        if (!emby1Connected) {
            throw new Error('Failed to connect to Emby Server 1');
        }
        if (!emby2Connected) {
            throw new Error('Failed to connect to Emby Server 2');
        }
        logger_1.logger.info('Successfully connected to both Emby servers');
        await this.ensureProxyLibraries();
    }
    async ensureProxyLibraries() {
        try {
            const emby2Libraries = await this.emby2.getLibraries();
            const proxyLibraryExists = emby2Libraries.some(lib => lib.Name === 'EmbyConnect Proxy');
            if (!proxyLibraryExists) {
                logger_1.logger.info('Creating EmbyConnect Proxy library on Emby Server 2...');
                await this.emby2.createVirtualFolder('EmbyConnect Proxy', 'mixed', []);
                logger_1.logger.info('Proxy library created successfully');
            }
        }
        catch (error) {
            logger_1.logger.error('Failed to ensure proxy libraries', error);
        }
    }
    async discoverContent(libraryId, force = false) {
        if (this.isDiscovering) {
            logger_1.logger.warn('Discovery already in progress');
            return;
        }
        this.isDiscovering = true;
        logger_1.logger.info('Starting content discovery from Emby Server 1...');
        const jobId = this.db.createSyncJob();
        try {
            const libraries = await this.emby1.getLibraries();
            let totalItemsProcessed = 0;
            let totalItemsFound = 0;
            for (const library of libraries) {
                if (libraryId && library.Id !== libraryId) {
                    continue;
                }
                logger_1.logger.info(`Discovering content in library: ${library.Name} (${library.Id})`);
                // Process each library completely
                const result = await this.discoverLibraryContent(library.Id, library.Name, jobId, force);
                totalItemsProcessed += result.processed;
                totalItemsFound += result.found;
            }
            this.db.updateSyncJob(jobId, {
                status: 'completed',
                items_processed: totalItemsProcessed,
                items_total: totalItemsFound,
                completed_at: new Date().toISOString()
            });
            logger_1.logger.info(`Content discovery completed. Found ${totalItemsFound} items, processed ${totalItemsProcessed}`);
        }
        catch (error) {
            logger_1.logger.error('Content discovery failed', error);
            this.db.updateSyncJob(jobId, {
                status: 'failed',
                error_message: error instanceof Error ? error.message : 'Unknown error',
                completed_at: new Date().toISOString()
            });
        }
        finally {
            this.isDiscovering = false;
        }
    }
    async discoverLibraryContent(libraryId, libraryName, jobId, force) {
        let processedItems = 0;
        let foundItems = 0;
        let consecutiveErrors = 0;
        const maxConsecutiveErrors = 5;
        try {
            // First, get the total count for this library
            const countResult = await this.emby1.getItems({
                parentId: libraryId,
                recursive: true,
                includeItemTypes: ['Movie', 'Series', 'Episode', 'Audio', 'MusicAlbum', 'BoxSet', 'Season', 'Video'],
                limit: 1,
                enableTotalRecordCount: true
            });
            const libraryTotal = countResult.TotalRecordCount;
            foundItems = libraryTotal;
            logger_1.logger.info(`Library ${libraryName} contains ${libraryTotal} items`);
            // Process in smaller batches to avoid timeouts
            const batchSize = 100; // Smaller batch size for reliability
            let startIndex = 0;
            let retryCount = 0;
            const maxRetries = 3;
            while (startIndex < libraryTotal) {
                try {
                    const endIndex = Math.min(startIndex + batchSize, libraryTotal);
                    logger_1.logger.info(`Fetching items ${startIndex + 1}-${endIndex} of ${libraryTotal} from ${libraryName}`);
                    const items = await this.emby1.getItems({
                        parentId: libraryId,
                        recursive: true,
                        includeItemTypes: ['Movie', 'Series', 'Episode', 'Audio', 'MusicAlbum', 'BoxSet', 'Season', 'Video'],
                        limit: batchSize,
                        startIndex: startIndex,
                        fields: ['Path', 'MediaSources', 'Overview', 'Genres', 'Studios', 'People', 'ProviderIds', 'DateCreated', 'ParentId'],
                        sortBy: 'DateCreated',
                        sortOrder: 'Ascending',
                        enableTotalRecordCount: false
                    });
                    // Process each item
                    for (const item of items.Items) {
                        try {
                            // Check if item already exists to avoid re-processing (unless force is true)
                            const existing = this.db.getSyncedContentByEmby1Id(item.Id);
                            if (!existing || force) {
                                await this.processDiscoveredItem(item, libraryId);
                            }
                            else {
                                logger_1.logger.debug(`Skipping existing item: ${item.Name}`);
                            }
                            processedItems++;
                            // Update progress every 25 items
                            if (processedItems % 25 === 0) {
                                this.db.updateSyncJob(jobId, { items_processed: processedItems });
                                logger_1.logger.info(`Progress: ${processedItems}/${foundItems} items processed`);
                            }
                        }
                        catch (itemError) {
                            logger_1.logger.error(`Failed to process item ${item.Name} (${item.Id})`, itemError);
                            // Continue processing other items even if one fails
                        }
                    }
                    // Successfully processed this batch
                    consecutiveErrors = 0;
                    retryCount = 0;
                    startIndex += batchSize;
                    // Small delay to avoid overwhelming the server
                    await new Promise(resolve => setTimeout(resolve, 50));
                }
                catch (batchError) {
                    consecutiveErrors++;
                    retryCount++;
                    logger_1.logger.error(`Failed to fetch batch starting at ${startIndex}`, batchError);
                    if (consecutiveErrors >= maxConsecutiveErrors) {
                        logger_1.logger.error(`Too many consecutive errors (${consecutiveErrors}), stopping discovery for ${libraryName}`);
                        break;
                    }
                    if (retryCount < maxRetries) {
                        logger_1.logger.info(`Retrying batch ${startIndex} (attempt ${retryCount + 1}/${maxRetries})...`);
                        await new Promise(resolve => setTimeout(resolve, 2000 * retryCount)); // Exponential backoff
                    }
                    else {
                        logger_1.logger.error(`Max retries reached for batch ${startIndex}, skipping to next batch`);
                        startIndex += batchSize;
                        retryCount = 0;
                    }
                }
            }
        }
        catch (error) {
            logger_1.logger.error(`Failed to discover content in library ${libraryName}`, error);
        }
        return { processed: processedItems, found: foundItems };
    }
    async processDiscoveredItem(item, libraryId) {
        try {
            const metadata = {
                overview: item.Overview,
                year: item.ProductionYear,
                rating: item.CommunityRating,
                officialRating: item.OfficialRating,
                genres: item.Genres,
                studios: item.Studios,
                people: item.People?.slice(0, 10), // Limit people to reduce data size
                imageTags: item.ImageTags,
                runTime: item.RunTimeTicks,
                premiereDate: item.PremiereDate,
                seriesId: item.SeriesId,
                seriesName: item.SeriesName,
                seasonId: item.SeasonId,
                seasonName: item.SeasonName,
                indexNumber: item.IndexNumber,
                parentIndexNumber: item.ParentIndexNumber,
                parentId: item.ParentId,
                path: item.Path
            };
            // Determine hierarchical relationships
            let seriesId;
            let seasonId;
            if (item.Type === 'Episode') {
                seriesId = item.SeriesId;
                seasonId = item.SeasonId;
            }
            else if (item.Type === 'Season') {
                seriesId = item.SeriesId || item.ParentId;
            }
            this.db.upsertSyncedContent({
                emby1_item_id: item.Id,
                name: item.Name || 'Unknown',
                type: item.Type,
                library_id: libraryId,
                parent_id: item.ParentId || item.SeriesId || item.SeasonId,
                series_id: seriesId,
                season_id: seasonId,
                path: item.Path,
                metadata: JSON.stringify(metadata),
                is_synced: false,
                is_enabled: true,
                premiere_date: item.PremiereDate || item.DateCreated
            });
            logger_1.logger.debug(`Processed: ${item.Name} (${item.Type})`);
        }
        catch (error) {
            logger_1.logger.error(`Error processing item ${item.Name}: ${error}`);
            throw error;
        }
    }
    async syncEnabledContent() {
        if (this.isSyncing) {
            logger_1.logger.warn('Sync already in progress, skipping...');
            return;
        }
        this.isSyncing = true;
        logger_1.logger.info('Starting content synchronization...');
        const jobId = this.db.createSyncJob();
        try {
            const enabledContent = this.db.getEnabledContent();
            const totalItems = enabledContent.length;
            let processedItems = 0;
            let syncedItems = 0;
            this.db.updateSyncJob(jobId, { items_total: totalItems });
            for (const content of enabledContent) {
                try {
                    const synced = await this.syncSingleItem(content.emby1_item_id);
                    if (synced) {
                        syncedItems++;
                    }
                    processedItems++;
                    if (processedItems % 10 === 0) {
                        this.db.updateSyncJob(jobId, { items_processed: processedItems });
                        logger_1.logger.info(`Synced ${syncedItems}/${processedItems} items`);
                    }
                }
                catch (error) {
                    logger_1.logger.error(`Failed to sync item ${content.name}`, error);
                }
            }
            this.db.updateSyncJob(jobId, {
                status: 'completed',
                items_processed: processedItems,
                completed_at: new Date().toISOString()
            });
            logger_1.logger.info(`Content sync completed. Synced ${syncedItems}/${totalItems} items`);
        }
        catch (error) {
            logger_1.logger.error('Content sync failed', error);
            this.db.updateSyncJob(jobId, {
                status: 'failed',
                error_message: error instanceof Error ? error.message : 'Unknown error',
                completed_at: new Date().toISOString()
            });
        }
        finally {
            this.isSyncing = false;
        }
    }
    async syncSingleItem(emby1ItemId) {
        try {
            const content = this.db.getSyncedContentByEmby1Id(emby1ItemId);
            if (!content) {
                logger_1.logger.warn(`Content not found in database: ${emby1ItemId}`);
                return false;
            }
            const emby1Item = await this.emby1.getItem(emby1ItemId);
            // Create or update the proxy entry
            const proxyPath = await this.createProxyPath(emby1Item);
            this.db.updateContentSyncStatus(emby1ItemId, true, proxyPath);
            return true;
        }
        catch (error) {
            logger_1.logger.error(`Failed to sync item ${emby1ItemId}`, error);
            return false;
        }
    }
    async createProxyPath(item) {
        // This would create the actual proxy entry on Emby Server 2
        // For now, we just return a proxy identifier
        return `proxy_${item.Id}`;
    }
    async toggleContentSync(contentId) {
        this.db.toggleContentEnabled(contentId);
        const content = this.db.getAllSyncedContent().find(c => c.id === contentId);
        if (content) {
            if (content.is_enabled) {
                await this.syncSingleItem(content.emby1_item_id);
            }
            else {
                logger_1.logger.info(`Content ${content.name} disabled from sync`);
            }
        }
    }
    async toggleSeriesSync(seriesId, enabled) {
        this.db.toggleSeriesEnabled(seriesId, enabled);
        logger_1.logger.info(`Series ${seriesId} and all its content ${enabled ? 'enabled' : 'disabled'} for sync`);
    }
    async toggleSeasonSync(seasonId, enabled) {
        this.db.toggleSeasonEnabled(seasonId, enabled);
        logger_1.logger.info(`Season ${seasonId} and all its episodes ${enabled ? 'enabled' : 'disabled'} for sync`);
    }
    async getProxyUrl(emby1ItemId, mediaType, imageType) {
        const content = this.db.getSyncedContentByEmby1Id(emby1ItemId);
        if (!content || !content.is_enabled) {
            return null;
        }
        try {
            if (mediaType === 'stream') {
                const item = await this.emby1.getItem(emby1ItemId);
                if (item.MediaSources && item.MediaSources.length > 0) {
                    return this.emby1.getStreamUrl(emby1ItemId, item.MediaSources[0].Id);
                }
            }
            else if (mediaType === 'image' && imageType) {
                const metadata = JSON.parse(content.metadata);
                const tag = metadata.imageTags?.[imageType];
                return this.emby1.getImageUrl(emby1ItemId, imageType, tag);
            }
        }
        catch (error) {
            logger_1.logger.error(`Failed to get proxy URL for ${emby1ItemId}`, error);
        }
        return null;
    }
    startAutoSync(intervalMinutes = 30) {
        if (this.syncTask) {
            this.syncTask.stop();
        }
        const cronExpression = `*/${intervalMinutes} * * * *`;
        this.syncTask = node_cron_1.default.schedule(cronExpression, async () => {
            logger_1.logger.info('Running scheduled content sync...');
            try {
                await this.syncEnabledContent();
            }
            catch (error) {
                logger_1.logger.error('Scheduled sync failed', error);
            }
        });
        logger_1.logger.info(`Auto-sync scheduled every ${intervalMinutes} minutes`);
    }
    stopAutoSync() {
        if (this.syncTask) {
            this.syncTask.stop();
            this.syncTask = null;
            logger_1.logger.info('Auto-sync stopped');
        }
    }
}
exports.ContentSyncService = ContentSyncService;
//# sourceMappingURL=content-sync.js.map
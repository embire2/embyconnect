import { EmbyClient } from './emby-client';
import { DatabaseService } from './database';
import { EmbyItem } from '../types/emby';
import { logger } from '../utils/logger';
import { DownloadManager, DownloadStats, DownloadJob } from './download-manager';

export interface SyncConflict {
  item: EmbyItem;
  existsOnEmby2: boolean;
  emby2Item?: EmbyItem;
  recommendation: 'skip' | 'proxy' | 'replace';
}

export interface SyncPlan {
  itemsToProxy: EmbyItem[];
  itemsToSkip: EmbyItem[];
  conflicts: SyncConflict[];
}

export class SmartSyncService {
  private emby1: EmbyClient;
  private emby2: EmbyClient;
  private db: DatabaseService;
  public downloadManager: DownloadManager;

  constructor(
    emby1Url: string,
    emby1ApiKey: string,
    emby2Url: string,
    emby2ApiKey: string,
    db: DatabaseService
  ) {
    this.emby1 = new EmbyClient(emby1Url, emby1ApiKey);
    this.emby2 = new EmbyClient(emby2Url, emby2ApiKey);
    this.db = db;
    this.downloadManager = new DownloadManager(db, emby1Url, emby1ApiKey);
  }

  /**
   * Check if content exists on Emby 2 and create a sync plan
   */
  async createSyncPlan(itemsToSync: string[]): Promise<SyncPlan> {
    logger.info(`Creating sync plan for ${itemsToSync.length} items: ${itemsToSync.join(', ')}`);
    
    const plan: SyncPlan = {
      itemsToProxy: [],
      itemsToSkip: [],
      conflicts: []
    };

    // First, expand series and seasons to get all episodes
    const allItems: EmbyItem[] = [];
    
    for (const itemId of itemsToSync) {
      try {
        // First, try to get episodes directly (in case it's a season)
        try {
          const episodes = await this.emby1.getEpisodes(itemId);
          if (episodes && episodes.length > 0) {
            logger.info(`Found ${episodes.length} episodes for what appears to be a season (ID: ${itemId})`);
            
            // Try to get season info, but if it fails (CDN issue), use episode data
            let seasonNumber: number | undefined;
            let seriesName: string | undefined;
            
            try {
              const seasonItem = await this.emby1.getItem(itemId);
              seasonNumber = seasonItem.IndexNumber;
              seriesName = seasonItem.SeriesName;
              logger.info(`Got season info: Season ${seasonNumber} of ${seriesName}`);
            } catch (seasonError) {
              // CDN doesn't support getting item by ID, extract from episodes
              logger.info(`Could not fetch season item directly (CDN limitation), extracting info from episodes`);
              if (episodes.length > 0) {
                seasonNumber = episodes[0].ParentIndexNumber;
                seriesName = episodes[0].SeriesName;
                logger.info(`Extracted from episodes: Season ${seasonNumber} of ${seriesName}`);
              }
            }
            
            // Make sure episodes have season number
            const episodesWithSeason = episodes.map((ep): EmbyItem => ({
              ...ep,
              ParentIndexNumber: seasonNumber ?? ep.ParentIndexNumber,
              SeriesName: seriesName ?? ep.SeriesName
            }));
            
            logger.info(`Processing ${episodesWithSeason.length} episodes from Season ${seasonNumber} of ${seriesName}`);
            allItems.push(...episodesWithSeason);
            continue;
          }
        } catch (seasonError) {
          // Not a season, continue to check if it's a series or individual item
          logger.info(`Item ${itemId} is not a season, checking if it's a series or episode`);
        }
        
        // Try to get item details from Emby 1
        const emby1Item = await this.emby1.getItem(itemId);
        
        if (emby1Item.Type === 'Series') {
          // Get all episodes for the series
          logger.info(`Processing series ${emby1Item.Name}`);
          const seasons = await this.emby1.getSeasons(itemId);
          for (const season of seasons) {
            const episodes = await this.emby1.getEpisodes(season.Id);
            logger.info(`Found ${episodes.length} episodes in ${season.Name} (Season ${season.IndexNumber})`);
            // Make sure episodes have season number
            const episodesWithSeason = episodes.map((ep): EmbyItem => ({
              ...ep,
              ParentIndexNumber: season.IndexNumber,
              SeriesName: emby1Item.Name
            }));
            allItems.push(...episodesWithSeason);
          }
        } else {
          // Individual episode or movie
          logger.info(`Adding individual item ${emby1Item.Name}`);
          allItems.push(emby1Item);
        }
      } catch (error) {
        logger.error(`Failed to process item ${itemId}:`, error);
      }
    }
    
    logger.info(`Expanded to ${allItems.length} total items to sync`);
    logger.info(`Items breakdown:`, allItems.map(item => ({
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
        logger.info(`Checking if "${item.Name}" (Type: ${item.Type}, Season: ${item.ParentIndexNumber}, Episode: ${item.IndexNumber}) exists on Emby 2...`);
        
        // Check if this content exists on Emby 2
        const existingItem = await this.findOnEmby2(item);
        
        if (existingItem) {
          // Content already exists on Emby 2
          logger.warn(`SKIPPING: "${item.Name}" already exists on Emby 2 (ID: ${existingItem.Id})`);
          plan.conflicts.push({
            item: item,
            existsOnEmby2: true,
            emby2Item: existingItem,
            recommendation: 'skip'
          });
          plan.itemsToSkip.push(item);
        } else {
          // Content doesn't exist on Emby 2, safe to proxy
          logger.info(`WILL DOWNLOAD: "${item.Name}" does not exist on Emby 2`);
          plan.itemsToProxy.push(item);
        }
      } catch (error) {
        logger.error(`Failed to check item ${item.Name}:`, error);
      }
    }
    
    // Log final summary
    logger.info('==== SYNC PLAN SUMMARY ====');
    logger.info(`Total items processed: ${allItems.length}`);
    logger.info(`Items to download: ${plan.itemsToProxy.length}`);
    logger.info(`Items to skip (already on Emby 2): ${plan.itemsToSkip.length}`);
    
    if (plan.itemsToProxy.length > 0) {
      logger.info('Items that WILL be downloaded:');
      plan.itemsToProxy.forEach(item => {
        logger.info(`  - ${item.Name} (S${item.ParentIndexNumber}E${item.IndexNumber})`);
      });
    }
    
    if (plan.itemsToSkip.length > 0) {
      logger.info('Items that will be SKIPPED:');
      plan.itemsToSkip.forEach(item => {
        logger.info(`  - ${item.Name} (S${item.ParentIndexNumber}E${item.IndexNumber})`);
      });
    }
    logger.info('============================');

    return plan;
  }

  /**
   * Find matching content on Emby 2
   */
  private async findOnEmby2(item: EmbyItem): Promise<EmbyItem | null> {
    try {
      logger.info(`[findOnEmby2] Searching for "${item.Name}" (Type: ${item.Type}) on Emby 2...`);
      
      // Search by name and type
      const searchResults = await this.emby2.searchContent(item.Name);
      logger.info(`[findOnEmby2] Search returned ${searchResults.length} results for "${item.Name}"`);
      
      // For series/seasons, we need exact matching
      if (item.Type === 'Series') {
        return searchResults.find(result => 
          result.Type === 'Series' && 
          result.Name === item.Name &&
          result.ProductionYear === item.ProductionYear
        ) || null;
      }
      
      if (item.Type === 'Season') {
        // First find the parent series
        const parentSeries = await this.findSeriesOnEmby2(item.SeriesName || '');
        if (!parentSeries) {
          logger.info(`Series ${item.SeriesName} not found on Emby 2`);
          return null;
        }
        
        // Then check for the specific season
        const seasons = await this.emby2.getSeasons(parentSeries.Id);
        const matchingSeason = seasons.find(season => 
          season.IndexNumber === item.IndexNumber
        );
        
        if (!matchingSeason) {
          logger.info(`Season ${item.IndexNumber} of ${item.SeriesName} not found on Emby 2 (series has seasons: ${seasons.map(s => s.IndexNumber).join(', ')})`);
        } else {
          logger.info(`Season ${item.IndexNumber} of ${item.SeriesName} found on Emby 2`);
        }
        
        return matchingSeason || null;
      }
      
      if (item.Type === 'Movie') {
        return searchResults.find(result => 
          result.Type === 'Movie' && 
          result.Name === item.Name &&
          result.ProductionYear === item.ProductionYear
        ) || null;
      }
      
      if (item.Type === 'Episode') {
        logger.info(`[findOnEmby2] Checking episode: "${item.Name}" S${item.ParentIndexNumber}E${item.IndexNumber} from series "${item.SeriesName}"`);
        
        // For episodes, we need to check if the specific season AND episode exist
        const parentSeries = await this.findSeriesOnEmby2(item.SeriesName || '');
        if (!parentSeries) {
          logger.info(`[findOnEmby2] Series "${item.SeriesName}" NOT FOUND on Emby 2 - episode is missing`);
          return null;
        }
        
        logger.info(`[findOnEmby2] Series "${item.SeriesName}" found on Emby 2 (ID: ${parentSeries.Id})`);
        
        // Check if the specific season exists
        const seasons = await this.emby2.getSeasons(parentSeries.Id);
        logger.info(`[findOnEmby2] Series has ${seasons.length} seasons on Emby 2: ${seasons.map(s => s.IndexNumber).join(', ')}`);
        
        const matchingSeason = seasons.find(season => 
          season.IndexNumber === item.ParentIndexNumber
        );
        
        if (!matchingSeason) {
          logger.info(`[findOnEmby2] Season ${item.ParentIndexNumber} NOT FOUND on Emby 2 - episode is missing`);
          logger.info(`[findOnEmby2] Available seasons: ${seasons.map(s => `S${s.IndexNumber}`).join(', ')}`);
          return null;
        }
        
        logger.info(`[findOnEmby2] Season ${item.ParentIndexNumber} found on Emby 2 (ID: ${matchingSeason.Id})`);
        
        // Season exists, check for the specific episode
        const episodes = await this.emby2.getEpisodes(matchingSeason.Id);
        logger.info(`[findOnEmby2] Season ${item.ParentIndexNumber} has ${episodes.length} episodes on Emby 2`);
        
        const matchingEpisode = episodes.find(ep => 
          ep.IndexNumber === item.IndexNumber
        );
        
        if (!matchingEpisode) {
          logger.info(`[findOnEmby2] Episode ${item.IndexNumber} NOT FOUND in season ${item.ParentIndexNumber} on Emby 2 - episode is missing`);
          logger.info(`[findOnEmby2] Available episodes in season: ${episodes.map(e => `E${e.IndexNumber}`).join(', ')}`);
        } else {
          logger.info(`[findOnEmby2] Episode ${item.Name} FOUND on Emby 2 (ID: ${matchingEpisode.Id}) - will skip`);
        }
        
        return matchingEpisode || null;
      }
      
      return null;
    } catch (error) {
      logger.error('Error searching Emby 2:', error);
      return null;
    }
  }

  /**
   * Find a series on Emby 2 by name
   */
  private async findSeriesOnEmby2(seriesName: string): Promise<EmbyItem | null> {
    if (!seriesName) return null;
    
    try {
      const searchResults = await this.emby2.searchContent(seriesName);
      return searchResults.find(result => 
        result.Type === 'Series' && 
        result.Name === seriesName
      ) || null;
    } catch (error) {
      logger.error('Error finding series on Emby 2:', error);
      return null;
    }
  }

  /**
   * Execute the sync plan - download content for non-duplicate items
   */
  async executeSyncPlan(plan: SyncPlan & { targetLibraryId?: string; targetLibraryName?: string }, targetDrive?: string): Promise<void> {
    logger.info('==== EXECUTING SYNC PLAN ====');
    logger.info(`Items to download: ${plan.itemsToProxy.length}`);
    logger.info(`Items to skip: ${plan.itemsToSkip.length}`);
    logger.info(`Target drive: ${targetDrive || 'auto-detect'}`);
    
    if (plan.itemsToProxy.length === 0) {
      logger.warn('NO ITEMS TO DOWNLOAD - All items already exist on Emby 2 or were skipped');
      logger.info('Skipped items:', plan.itemsToSkip.map(i => `${i.Name} (S${i.ParentIndexNumber}E${i.IndexNumber})`));
      return;
    }
    
    logger.info(`Items to download:`, plan.itemsToProxy.map(i => `${i.Name} (${i.Id})`));
    
    // Test network drive first
    const isDriveReady = await this.downloadManager.testNetworkDrive();
    logger.info(`Network drive test result: ${isDriveReady}`);
    if (!isDriveReady) {
      throw new Error('Network drive is not accessible. Please check mount point at /mnt/emby-realitytv');
    }
    
    // Use specified library or ensure proxy library exists
    const targetLibraryId = plan.targetLibraryId || await this.ensureProxyLibrary();
    
    // Store target library info for later use
    logger.info(`Using target library: ${targetLibraryId}`);
    
    for (const item of plan.itemsToProxy) {
      try {
        // Add download job for each episode
        const mediaSource = item.MediaSources?.[0];
        const libraryContext = this.extractLibraryContext(item);
        const jobId = await this.downloadManager.addDownloadJob(
          item.Id,
          item.Name,
          item.SeriesName,
          item.ParentIndexNumber, // Season number
          item.IndexNumber, // Episode number
          mediaSource, // Pass media source if available
          targetDrive, // Pass selected drive
          libraryContext.libraryId,
          libraryContext.libraryName,
          libraryContext.libraryType,
          libraryContext.seriesId
        );
        
        // Store in database as synced (but download pending)
        await this.db.upsertSyncedContent({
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
        
        logger.info(`Queued download for: ${item.Name} (${item.Type}) - Job ID: ${jobId}`);
      } catch (error) {
        logger.error(`Failed to queue download for ${item.Name}:`, error);
      }
    }
  }

  /**
   * Ensure the proxy library exists on Emby 2
   */
  private async ensureProxyLibrary(): Promise<void> {
    try {
      const libraries = await this.emby2.getLibraries();
      const proxyLibrary = libraries.find(lib => lib.Name === 'EmbyConnect Proxy');
      
      if (!proxyLibrary) {
        logger.info('Creating EmbyConnect Proxy library on Emby 2...');
        await this.emby2.createVirtualFolder('EmbyConnect Proxy', 'mixed', []);
      }
    } catch (error) {
      logger.error('Failed to ensure proxy library:', error);
    }
  }



  /**
   * Stream content from Emby 1 through our proxy
   */
  async proxyStream(itemId: string): Promise<string> {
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
  async getProxyMetadata(itemId: string): Promise<EmbyItem> {
    return await this.emby1.getItem(itemId);
  }

  /**
   * Get download statistics
   */
  async getDownloadStats(): Promise<DownloadStats> {
    return this.downloadManager.getDownloadStats();
  }

  /**
   * Get download job history
   */
  async getDownloadHistory(limit: number = 50): Promise<DownloadJob[]> {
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
  async cancelDownload(jobId: string) {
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
  async retrySingleDownload(jobId: string) {
    return this.downloadManager.retrySingleJob(jobId);
  }

  private extractLibraryContext(item: EmbyItem): {
    libraryId?: string;
    libraryName?: string;
    libraryType?: string;
    seriesId?: string;
  } {
    const source = item as Record<string, unknown>;

    const readString = (...keys: string[]): string | undefined => {
      for (const key of keys) {
        const raw = source[key];
        if (typeof raw === 'string') {
          const trimmed = raw.trim();
          if (trimmed.length > 0) {
            return trimmed;
          }
        }
      }
      return undefined;
    };

    const libraryId = readString('LibraryId', 'library_id', 'ParentLibraryId', 'CollectionId');
    const libraryName = readString('LibraryName', 'library_name', 'CollectionName') ?? item.SeriesName ?? item.Name;
    const libraryType = readString('LibraryType', 'library_type', 'CollectionType') ?? item.Type;
    const seriesId = readString('SeriesId', 'series_id') ?? item.SeriesId;

    return {
      libraryId,
      libraryName,
      libraryType,
      seriesId,
    };
  }
}

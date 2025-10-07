import axios, { AxiosInstance, isAxiosError } from 'axios';
import { EmbyItem, EmbyLibrary, EmbyUser, EmbySystemInfo, type EmbyImageType } from '../types/emby';
import { logger } from '../utils/logger';

export class EmbyClient {
  public client: AxiosInstance;
  private serverUrl: string;
  private apiKey: string;

  constructor(serverUrl: string, apiKey: string) {
    this.serverUrl = serverUrl.replace(/\/$/, '');
    this.apiKey = apiKey;
    
    this.client = axios.create({
      baseURL: this.serverUrl,
      headers: {
        'X-Emby-Token': apiKey,
        'Accept': 'application/json',
        'Content-Type': 'application/json'
      },
      timeout: 30000
    });

    this.client.interceptors.response.use(
      response => response,
      error => {
        logger.error(`Emby API Error: ${error.message}`, {
          url: error.config?.url,
          status: error.response?.status,
          data: error.response?.data
        });
        throw error;
      }
    );
  }

  async getSystemInfo(): Promise<EmbySystemInfo> {
    const response = await this.client.get('/System/Info');
    return response.data;
  }

  async getUsers(): Promise<EmbyUser[]> {
    const response = await this.client.get('/Users');
    return response.data;
  }

  async getLibraries(userId?: string): Promise<EmbyLibrary[]> {
    const url = userId ? `/Users/${userId}/Views` : '/Library/VirtualFolders';
    const response = await this.client.get(url);
    return userId ? response.data.Items : response.data;
  }

  async getItems(params: {
    userId?: string;
    parentId?: string;
    includeItemTypes?: string[];
    recursive?: boolean;
    sortBy?: string;
    sortOrder?: 'Ascending' | 'Descending';
    limit?: number;
    startIndex?: number;
    fields?: string[];
    enableImages?: boolean;
    enableUserData?: boolean;
    enableTotalRecordCount?: boolean;
  }): Promise<{ Items: EmbyItem[]; TotalRecordCount: number }> {
    const queryParams: Record<string, unknown> = {
      ParentId: params.parentId,
      IncludeItemTypes: params.includeItemTypes?.join(','),
      Recursive: params.recursive ?? true,
      SortBy: params.sortBy || 'SortName',
      SortOrder: params.sortOrder || 'Ascending',
      Limit: params.limit || 100,
      StartIndex: params.startIndex || 0,
      Fields: params.fields?.join(',') || 'BasicSyncInfo,CanDelete,PrimaryImageAspectRatio,ProductionYear,Status,EndDate',
      EnableImages: params.enableImages ?? true,
      EnableUserData: params.enableUserData ?? true,
      EnableTotalRecordCount: params.enableTotalRecordCount ?? true
    };

    Object.keys(queryParams).forEach(key => {
      if (queryParams[key] === undefined || queryParams[key] === '') {
        delete queryParams[key];
      }
    });

    const url = params.userId ? `/Users/${params.userId}/Items` : '/Items';
    const response = await this.client.get(url, { params: queryParams });
    return response.data;
  }

  async getItem(itemId: string, userId?: string): Promise<EmbyItem> {
    const url = userId ? `/Users/${userId}/Items/${itemId}` : `/Items/${itemId}`;
    const response = await this.client.get(url);
    return response.data;
  }

  async searchItems(query: string, params?: {
    userId?: string;
    includeItemTypes?: string[];
    limit?: number;
    searchTerm?: string;
  }): Promise<{ Items: EmbyItem[]; TotalRecordCount: number }> {
    const queryParams: Record<string, unknown> = {
      SearchTerm: query,
      IncludeItemTypes: params?.includeItemTypes?.join(','),
      Limit: params?.limit || 50,
      Recursive: true,
      EnableTotalRecordCount: true,
      Fields: 'BasicSyncInfo,CanDelete,PrimaryImageAspectRatio,ProductionYear,Status,EndDate'
    };

    Object.keys(queryParams).forEach(key => {
      if (queryParams[key] === undefined || queryParams[key] === '') {
        delete queryParams[key];
      }
    });

    const url = params?.userId ? `/Users/${params.userId}/Items` : '/Items';
    const response = await this.client.get(url, { params: queryParams });
    return response.data;
  }

  getImageUrl(itemId: string, imageType: EmbyImageType = 'Primary', tag?: string): string {
    const params = tag ? `?tag=${tag}` : '';
    return `${this.serverUrl}/Items/${itemId}/Images/${imageType}${params}`;
  }


  async createVirtualFolder(name: string, collectionType: string, paths: string[]): Promise<void> {
    await this.client.post('/Library/VirtualFolders', {
      Name: name,
      CollectionType: collectionType,
      Paths: paths,
      RefreshLibrary: false
    });
  }

  async searchContent(query: string): Promise<EmbyItem[]> {
    const response = await this.client.get('/Items', {
      params: {
        SearchTerm: query,
        Recursive: true,
        IncludeItemTypes: 'Movie,Series,Season,Episode',
        Fields: 'BasicSyncInfo,Overview,Year,PremiereDate,SeriesName,SeasonName,IndexNumber,ParentIndexNumber',
        Limit: 100
      }
    });
    return response.data.Items || [];
  }

  async getSeasons(seriesId: string): Promise<EmbyItem[]> {
    const response = await this.client.get('/Items', {
      params: {
        ParentId: seriesId,
        IncludeItemTypes: 'Season',
        Fields: 'BasicSyncInfo,Overview,IndexNumber,ChildCount,RecursiveItemCount,ItemCounts',
        SortBy: 'IndexNumber',
        SortOrder: 'Ascending',
        Recursive: false,
        EnableTotalRecordCount: true
      }
    });

    // If ChildCount is not available, fetch episode count for each season
    const seasons: EmbyItem[] = response.data.Items || [];

    // Enhance seasons with episode counts if missing
      const enhancedSeasons = await Promise.all(seasons.map(async (season: EmbyItem) => {
      if (!season.ChildCount && season.Id) {
        try {
          // Get episodes for this season
          const episodesResponse = await this.client.get('/Items', {
            params: {
              ParentId: season.Id,
              IncludeItemTypes: 'Episode',
              Fields: 'Name',
              Limit: 1000
            }
          });
          const episodeCount = episodesResponse.data.TotalRecordCount || episodesResponse.data.Items?.length || 0;

          return {
            ...season,
            ChildCount: episodeCount
          };
        } catch (error) {
          logger.warn(`Failed to get episode count for season ${season.Id}:`, error);
          return season;
        }
      }
      return season;
    }));

    return enhancedSeasons;
  }

  async getEpisodes(seasonId: string): Promise<EmbyItem[]> {
    const response = await this.client.get('/Items', {
      params: {
        ParentId: seasonId,
        IncludeItemTypes: 'Episode',
        Fields: 'BasicSyncInfo,Overview,IndexNumber,PremiereDate,Path,MediaSources,ParentIndexNumber',
        SortBy: 'IndexNumber',
        SortOrder: 'Ascending'
      }
    });
    return response.data.Items || [];
  }

  async addVirtualFolderPath(libraryName: string, path: string): Promise<void> {
    await this.client.post('/Library/VirtualFolders/Paths', {
      Name: libraryName,
      Path: path,
      RefreshLibrary: false
    });
  }

  async removeVirtualFolderPath(libraryName: string, path: string): Promise<void> {
    await this.client.delete('/Library/VirtualFolders/Paths', {
      params: {
        name: libraryName,
        path: path,
        refreshLibrary: false
      }
    });
  }

  async refreshLibrary(libraryId?: string): Promise<void> {
    if (libraryId) {
      await this.client.post(`/Items/${libraryId}/Refresh`, {
        Recursive: true,
        ImageRefreshMode: 'Default',
        MetadataRefreshMode: 'Default',
        ReplaceAllImages: false,
        ReplaceAllMetadata: false
      });
    } else {
      await this.client.post('/Library/Refresh');
    }
  }

  getDirectStreamUrl(itemId: string, mediaSourceId: string): string {
    return `${this.serverUrl}/Videos/${itemId}/stream?api_key=${this.apiKey}&MediaSourceId=${mediaSourceId}&Static=true`;
  }

  getStreamUrl(itemId: string, mediaSourceId: string): string {
    return `${this.serverUrl}/Videos/${itemId}/stream?api_key=${this.apiKey}&MediaSourceId=${mediaSourceId}`;
  }

  async getLatestMovies(libraryIds: string[], limit: number = 100): Promise<EmbyItem[]> {
    const allMovies: EmbyItem[] = [];
    
    for (const libraryId of libraryIds) {
      try {
        const response = await this.client.get('/Items', {
          params: {
            ParentId: libraryId,
            IncludeItemTypes: 'Movie',
            Recursive: true,
            Fields: 'BasicSyncInfo,Overview,Year,PremiereDate,Genres,ProductionYear,CommunityRating,ProviderIds,MediaSources,Path,DateCreated',
            SortBy: 'DateCreated,DateAdded',
            SortOrder: 'Descending',
            Limit: Math.ceil(limit / libraryIds.length), // Distribute evenly across libraries
            EnableImages: true,
            EnableUserData: false,
            EnableTotalRecordCount: false
          }
        });
        
        if (response.data.Items) {
          allMovies.push(...response.data.Items);
        }
      } catch (error) {
        logger.error(`Failed to get latest movies from library ${libraryId}`, error);
      }
    }
    
    // Sort all movies by DateCreated and limit
    return allMovies
      .sort((a, b) => {
        const dateA = new Date(a.DateCreated || '1970-01-01').getTime();
        const dateB = new Date(b.DateCreated || '1970-01-01').getTime();
        return dateB - dateA; // Descending order
      })
      .slice(0, limit);
  }

  async searchMoviesInLibraries(query: string, libraryIds: string[], limit: number = 50): Promise<EmbyItem[]> {
    const allMovies: EmbyItem[] = [];
    
    for (const libraryId of libraryIds) {
      try {
        const response = await this.client.get('/Items', {
          params: {
            ParentId: libraryId,
            SearchTerm: query,
            IncludeItemTypes: 'Movie',
            Recursive: true,
            Fields: 'BasicSyncInfo,Overview,Year,PremiereDate,Genres,ProductionYear,CommunityRating,ProviderIds,MediaSources,Path',
            Limit: Math.ceil(limit / libraryIds.length),
            EnableImages: true,
            EnableUserData: false,
            EnableTotalRecordCount: false
          }
        });
        
        if (response.data.Items) {
          allMovies.push(...response.data.Items);
        }
      } catch (error) {
        logger.error(`Failed to search movies in library ${libraryId}`, error);
      }
    }
    
    return allMovies.slice(0, limit);
  }

  async getMovieLibraries(): Promise<EmbyLibrary[]> {
    try {
      const libraries = await this.getLibraries();
      // Filter for movie libraries
      return libraries.filter(lib =>
        lib.CollectionType === 'movies' ||
        (lib.CollectionType === 'mixed' && lib.Name.toLowerCase().includes('movie'))
      );
    } catch (error) {
      logger.error('Failed to get movie libraries', error);
      return [];
    }
  }

  async findSeriesByName(seriesName: string): Promise<EmbyItem | null> {
    try {
      // For Emby 2, we need to use user context and recursive search
      let searchUrl = '/Items';
      const searchParams: Record<string, unknown> = {
        SearchTerm: seriesName,
        IncludeItemTypes: 'Series',
        Fields: 'BasicSyncInfo',
        Limit: 50
      };

      // Check if this is Emby 2 (port 8096 or 8097)
      if (this.serverUrl.includes(':8096') || this.serverUrl.includes(':8097')) {
        // Get the first user for context
        const users = await this.getUsers();
        if (users && users.length > 0) {
          searchUrl = `/Users/${users[0].Id}/Items`;
          searchParams.Recursive = true; // Add recursive search for Emby 2
          logger.debug(`Using user context for Emby 2 search: ${users[0].Name}`);
        }
      }

      const response = await this.client.get(searchUrl, {
        params: searchParams
      });

      // Find exact match by name
      const series = response.data.Items?.find((item: EmbyItem) =>
        item.Name.toLowerCase() === seriesName.toLowerCase()
      );

      if (series) {
        logger.info(`Found series "${seriesName}" on ${this.serverUrl}: ${series.Id}`);
      } else {
        logger.debug(`Series "${seriesName}" not found on ${this.serverUrl}`);
        // Log what we did find for debugging
        if (response.data.Items && response.data.Items.length > 0) {
          logger.debug(`Found ${response.data.Items.length} items, but no exact match for "${seriesName}"`);
        }
      }

      return series || null;
    } catch (error) {
      logger.error('Failed to search for series', error);
      return null;
    }
  }

  async findMovieByName(movieName: string): Promise<EmbyItem | null> {
    try {
      const response = await this.client.get('/Items', {
        params: {
          SearchTerm: movieName,
          IncludeItemTypes: 'Movie',
          Fields: 'BasicSyncInfo',
          Limit: 10
        }
      });

      // Find exact match by name
      const movie = response.data.Items?.find((item: EmbyItem) =>
        item.Name.toLowerCase() === movieName.toLowerCase()
      );

      return movie || null;
    } catch (error) {
      logger.error('Failed to search for movie', error);
      return null;
    }
  }

  async itemExists(itemId: string): Promise<boolean> {
    try {
      const response = await this.client.get(`/Items/${itemId}`);
      return response.data && response.data.Id === itemId;
    } catch (error: unknown) {
      if (isAxiosError(error) && error.response?.status === 404) {
        return false;
      }
      const message = error instanceof Error ? error.message : 'Unknown error';
      logger.warn(`Failed to check if item ${itemId} exists:`, message);
      return false;
    }
  }

  async testConnection(): Promise<boolean> {
    try {
      await this.getSystemInfo();
      return true;
    } catch (error) {
      logger.error(`Failed to connect to Emby server at ${this.serverUrl}`, error);
      return false;
    }
  }
}

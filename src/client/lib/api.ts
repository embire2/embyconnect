import axios from 'axios';
import type { EmbyItem, EmbyMediaSource } from '../types/emby';

const api = axios.create({
  baseURL: '/api',
  headers: {
    'Content-Type': 'application/json',
  },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      localStorage.removeItem('token');
      window.location.href = '/login';
    }
    return Promise.reject(error);
  }
);

export interface LoginCredentials {
  username: string;
  password: string;
}

export interface SyncedContent {
  id: string;
  emby1_item_id: string;
  emby2_item_id?: string;
  name: string;
  type: string;
  library_id?: string;
  parent_id?: string;
  path?: string;
  metadata: string;
  is_synced: boolean;
  is_enabled: boolean;
  last_synced?: string;
  created_at: string;
  updated_at: string;
}

export interface SyncJob {
  id: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  started_at?: string;
  completed_at?: string;
  items_processed: number;
  items_total: number;
  error_message?: string;
  created_at: string;
}

export interface SyncStatus {
  latestJob?: SyncJob;
  stats: {
    total: number;
    enabled: number;
    synced: number;
  };
}

export interface SeriesSummary {
  emby1_item_id: string;
  name: string;
  type: string;
  season_count: number;
  episode_count: number;
  is_enabled: boolean;
  metadata: string;
}

export interface SeasonSummary {
  emby1_item_id: string;
  name: string;
  type: string;
  episode_count?: number;
  is_enabled: boolean;
  metadata: string;
}

export interface EpisodeSummary {
  emby1_item_id: string;
  name: string;
  type?: string;
  metadata?: string;
}

export interface MovieSummary {
  emby1_item_id: string;
  name: string;
  type: string;
  is_enabled: boolean;
  metadata: string;
  premiere_date?: string;
}

export interface EmbySeasonSummary {
  Id: string;
  Name: string;
  IndexNumber?: number;
  ParentIndexNumber?: number;
  SeriesName?: string;
  ChildCount?: number;
  LibraryId?: string | null;
  library_id?: string | null;
}

export interface EmbyEpisodeSummary {
  Id: string;
  Name: string;
  IndexNumber?: number;
  ParentIndexNumber?: number;
  SeriesName?: string;
  SeasonName?: string;
}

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
  targetLibraryId?: string;
  targetLibraryName?: string;
}

export interface SyncPlanResponse extends SyncPlan {
  itemsToProxy: EmbyItem[];
  itemsToSkip: EmbyItem[];
}

export interface AddSyncItemRequest {
  emby1_item_id: string;
  name: string;
  type: string;
  metadata: string;
  target_library_id?: string;
  target_library_name?: string;
}

export interface ExecuteSyncPlanResponse {
  message: string;
}

export interface SeasonCheckRequestSeason {
  Id: string;
  Name: string;
  IndexNumber?: number;
}

export interface SeasonStatus {
  seasonId: string;
  seasonName: string;
  indexNumber?: number;
  existsOnEmby2: boolean;
  emby2SeasonId: string | null;
}

export interface SeasonStatusResponse {
  seasonStatus: SeasonStatus[];
}

export interface MovieDuplicateRequestItem {
  Id: string;
  Name: string;
}

export interface MovieDuplicateStatus {
  movieId: string;
  movieName: string;
  existsOnEmby2: boolean;
  emby2MovieId: string | null;
}

export interface MovieDuplicateResponse {
  movieStatus: MovieDuplicateStatus[];
}

export interface ProxiedMediaSource extends EmbyMediaSource {
  DirectStreamUrl: string;
  TranscodingUrl: null;
  RequiresOpening: boolean;
  RequiresClosing: boolean;
}

export interface ProxyPlaybackInfo {
  MediaSources: ProxiedMediaSource[];
  PlaySessionId: string;
}

export const authApi = {
  login: async (credentials: LoginCredentials) => {
    const response = await api.post('/auth/login', credentials);
    return response.data;
  },

  changePassword: async (currentPassword: string, newPassword: string) => {
    const response = await api.post('/auth/change-password', {
      currentPassword,
      newPassword,
    });
    return response.data;
  },
};

export interface PaginatedResponse<T> {
  items: T[];
  pagination: {
    currentPage: number;
    totalPages: number;
    totalItems: number;
    itemsPerPage: number;
    hasNext: boolean;
    hasPrev: boolean;
  };
}

export const contentApi = {
  getContent: async (params?: {
    search?: string;
    type?: string;
    enabled?: boolean;
    page?: number;
    limit?: number;
  }) => {
    const response = await api.get<PaginatedResponse<SyncedContent>>('/content', { params });
    return response.data;
  },

  getSeries: async (): Promise<SeriesSummary[]> => {
    const response = await api.get<SeriesSummary[]>('/content/series');
    return response.data;
  },

  getSeasons: async (seriesId: string): Promise<SeasonSummary[]> => {
    const response = await api.get<SeasonSummary[]>(`/content/series/${seriesId}/seasons`);
    return response.data;
  },

  getSeriesStorageStatus: async (seriesId: string) => {
    const response = await api.get(`/content/series/${seriesId}/storage-status`);
    return response.data;
  },

  getEpisodes: async (seasonId: string): Promise<EpisodeSummary[]> => {
    const response = await api.get<EpisodeSummary[]>(`/content/season/${seasonId}/episodes`);
    return response.data;
  },

  getMovies: async (): Promise<MovieSummary[]> => {
    const response = await api.get<MovieSummary[]>('/content/movies');
    return response.data;
  },

  toggleContent: async (id: string) => {
    const response = await api.post(`/content/${id}/toggle`);
    return response.data;
  },

  toggleSeries: async (seriesId: string, enabled: boolean) => {
    const response = await api.post(`/content/series/${seriesId}/toggle`, { enabled });
    return response.data;
  },

  toggleSeason: async (seasonId: string, enabled: boolean) => {
    const response = await api.post(`/content/season/${seasonId}/toggle`, { enabled });
    return response.data;
  },

  deleteContent: async (id: string) => {
    const response = await api.delete(`/content/${id}`);
    return response.data;
  },
};

export const syncApi = {
  discoverContent: async (libraryId?: string) => {
    const response = await api.post('/sync/discover', { libraryId });
    return response.data;
  },

  runSync: async () => {
    const response = await api.post('/sync/run');
    return response.data;
  },

  getSyncJobs: async () => {
    const response = await api.get<SyncJob[]>('/sync/jobs');
    return response.data;
  },

  getSyncStatus: async () => {
    const response = await api.get<SyncStatus>('/sync/status');
    return response.data;
  },
};

export const embyApi = {
  searchContent: async (query: string): Promise<ContentSearchResult[]> => {
    const response = await api.get<ContentSearchResult[]>('/emby/search', { params: { query } });
    return response.data;
  },

  getSeriesSeasons: async (seriesId: string): Promise<EmbySeasonSummary[]> => {
    const response = await api.get<EmbySeasonSummary[]>(`/emby/series/${seriesId}/seasons`);
    return response.data;
  },

  getSeasonEpisodes: async (seasonId: string): Promise<EmbyEpisodeSummary[]> => {
    const response = await api.get<EmbyEpisodeSummary[]>(`/emby/season/${seasonId}/episodes`);
    return response.data;
  },

  getEmby2Libraries: async () => {
    const response = await api.get('/emby2/libraries');
    return response.data;
  },
};

// Update contentApi to include new methods
contentApi.getSyncedItems = async (): Promise<SyncedContent[]> => {
  const response = await api.get<SyncedContent[]>('/sync/synced-items');
  return response.data;
};

contentApi.addToSync = async (item: AddSyncItemRequest): Promise<{ message: string }> => {
  const response = await api.post<{ message: string }>('/sync/add-item', item);
  return response.data;
};

contentApi.removeFromSync = async (itemId: string): Promise<{ message: string }> => {
  const response = await api.delete<{ message: string }>(`/sync/remove-item/${itemId}`);
  return response.data;
};

contentApi.checkConflicts = async (itemIds: string[]): Promise<SyncPlanResponse> => {
  const response = await api.post<SyncPlanResponse>('/sync/check-conflicts', { itemIds });
  return response.data;
};

contentApi.executeSyncPlan = async (plan: SyncPlan, targetDrive?: string): Promise<ExecuteSyncPlanResponse> => {
  const response = await api.post<ExecuteSyncPlanResponse>('/sync/execute-plan', { plan, targetDrive });
  return response.data;
};

contentApi.getPlaybackInfo = async (itemId: string): Promise<ProxyPlaybackInfo> => {
  const response = await api.get<ProxyPlaybackInfo>(`/proxy/playbackinfo/${itemId}`);
  return response.data;
};

// Add search functionality for Movies and Series
contentApi.search = async (query: string): Promise<ContentSearchResult[]> => {
  const response = await api.get('/emby/search', { params: { query } });
  return response.data;
};

contentApi.getSeriesDetails = async (seriesId: string) => {
  const response = await api.get(`/emby/series/${seriesId}/seasons`);
  return response.data;
};

contentApi.checkSeasonsStatus = async (
  seriesName: string,
  seasons: SeasonCheckRequestSeason[]
): Promise<SeasonStatusResponse> => {
  const response = await api.post<SeasonStatusResponse>('/emby/series/check-seasons', { seriesName, seasons });
  return response.data;
};

contentApi.checkMovieDuplicates = async (
  movies: MovieDuplicateRequestItem[]
): Promise<MovieDuplicateResponse> => {
  const response = await api.post<MovieDuplicateResponse>('/emby/movies/check-duplicates', { movies });
  return response.data;
};

// Movie management API
export const movieApi = {
  getLibraries: async () => {
    const response = await api.get('/movies/libraries');
    return response.data;
  },

  configureLibraries: async (selectedLibraries: string[]) => {
    const response = await api.post('/movies/libraries/configure', { selectedLibraries });
    return response.data;
  },

  getLatestMovies: async () => {
    const response = await api.get('/movies/latest');
    return response.data;
  },

  syncLatestMovies: async () => {
    const response = await api.post('/movies/sync-latest');
    return response.data;
  },

  searchMovies: async (query: string, source: 'cached' | 'live' = 'cached') => {
    const response = await api.get('/movies/search', { params: { query, source } });
    return response.data;
  },

  downloadMovies: async (movies: string[], targetDrive?: string) => {
    const response = await api.post('/movies/download', { movies, targetDrive });
    return response.data;
  },

  getDrives: async () => {
    const response = await api.get('/drives');
    return response.data;
  }
};

export const driveApi = {
  getAll: async () => {
    const response = await api.get('/drives');
    return response.data;
  },

  getCustom: async () => {
    const response = await api.get('/drives/custom');
    return response.data;
  },

  addCustom: async (drive: { name: string; path: string; type?: string }) => {
    const response = await api.post('/drives/custom', drive);
    return response.data;
  },

  deleteCustom: async (id: number, removeDirectory: boolean) => {
    const response = await api.delete(`/drives/custom/${id}`, {
      params: { removeDirectory }
    });
    return response.data;
  },

  unmount: async (drivePath: string) => {
    const response = await api.post('/drives/unmount', { path: drivePath });
    return response.data;
  },

  runMountCommand: async (command: string) => {
    const response = await api.post('/drives/mount', { command });
    return response.data;
  }
};

export interface MovieLibrary {
  Id: string;
  Name: string;
  CollectionType: string;
  is_selected: boolean;
  library_id: string;
  library_name: string;
}

export interface LatestMovie {
  id: number;
  emby1_item_id: string;
  name: string;
  library_id: string;
  library_name?: string;
  metadata: string;
  premiere_date?: string;
  date_added: string;
  is_on_emby2: boolean;
  emby2_item_id?: string;
  created_at: string;
  updated_at: string;
}

export interface ContentSearchResult {
  Id: string;
  Name: string;
  Type: 'Movie' | 'Series' | 'Season' | 'Episode';
  Year?: number;
  ProductionYear?: number;
  SeriesName?: string;
  SeasonName?: string;
  IndexNumber?: number;
  ParentIndexNumber?: number;
  ImageTags?: EmbyItem['ImageTags'];
  Overview?: string;
  PremiereDate?: string;
  MediaSources?: EmbyMediaSource[];
  Genres?: string[];
  CommunityRating?: number;
}


export default api;

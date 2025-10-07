import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Search, Film, Tv, Settings, RefreshCw, Download, ChevronRight, ChevronDown, Loader2, CheckCircle, AlertCircle } from 'lucide-react';
import DriveSelectionDialog from '../components/DriveSelectionDialog';
import { useAuthStore } from '../stores/auth';
import { LatestMovie, ContentSearchResult } from '../lib/api';

function handleUnauthorized(status: number, context: string) {
  if (status !== 401) {
    return;
  }

  console.warn(`[API] ${context} request returned 401. Clearing session.`);
  const { logout } = useAuthStore.getState();
  logout();

  if (typeof window !== 'undefined') {
    const params = new URLSearchParams({ reason: 'session-expired' });
    window.location.replace(`/login?${params.toString()}`);
  }

  throw new Error('Session expired');
}

// Comprehensive API functions with error logging
const api = {
  async searchContent(query: string, contentType?: string): Promise<ContentSearchItem[]> {
    console.log(`[API] Searching content: query="${query}", type="${contentType}"`);
    try {
      const response = await fetch(`/api/emby/search?query=${encodeURIComponent(query)}`, {
        headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
      });

      if (!response.ok) {
        handleUnauthorized(response.status, 'Content search');
        console.error(`[API] Search failed: ${response.status} ${response.statusText}`);
        throw new Error('Failed to search content');
      }

      const payload = (await response.json()) as unknown;
      if (!Array.isArray(payload)) {
        console.warn('[API] Search returned unexpected payload structure');
        return [];
      }

      const results = payload as ContentSearchItem[];
      console.log(`[API] Search returned ${results.length} results`);

      // Filter by content type if specified
      if (contentType && contentType !== 'both') {
        const filtered = results.filter((item) => {
          const itemType = item.Type?.toLowerCase();
          return contentType === 'movies' ? itemType === 'movie' : itemType === 'series';
        });
        console.log(`[API] Filtered to ${filtered.length} ${contentType}`);
        return filtered;
      }
      return results;
    } catch (error) {
      console.error('[API] Search error:', error);
      throw error;
    }
  },

  async getLatestMovies(): Promise<LatestMovie[]> {
    console.log('[API] Fetching latest movies');
    try {
      const response = await fetch('/api/movies/latest', {
        headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
      });

      if (!response.ok) {
        handleUnauthorized(response.status, 'Latest movies');
        console.error(`[API] Latest movies failed: ${response.status}`);
        throw new Error('Failed to fetch movies');
      }

      const payload = (await response.json()) as unknown;

      if (Array.isArray(payload)) {
        console.log(`[API] Fetched ${payload.length} movies with metadata`);
        return payload as LatestMovie[];
      }

      if (typeof payload === 'object' && payload !== null && Array.isArray((payload as { movies?: unknown[] }).movies)) {
        const movies = (payload as { movies: LatestMovie[] }).movies;
        console.log(`[API] Fetched ${movies.length} movies (wrapped response)`);
        return movies;
      }

      console.warn('[API] Unexpected latest movies payload structure', payload);
      return [];
    } catch (error) {
      console.error('[API] Latest movies error:', error);
      throw error;
    }
  },

  async syncLatestMovies(): Promise<{ message?: string }> {
    console.log('[API] Triggering latest movie sync');
    const response = await fetch('/api/movies/sync-latest', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${localStorage.getItem('token')}`
      }
    });

    if (!response.ok) {
      handleUnauthorized(response.status, 'Sync latest movies');
      const errorText = await response.text();
      console.error('[API] Sync latest failed:', errorText);
      throw new Error(errorText || 'Failed to sync latest movies');
    }

    const result = (await response.json()) as { message?: string };
    console.log('[API] Sync latest result:', result);
    return result;
  },

  async getSeriesSeasons(seriesId: string): Promise<SeasonInfo[]> {
    console.log(`[API] Fetching seasons for series: ${seriesId}`);
    try {
      const response = await fetch(`/api/emby/series/${seriesId}/seasons`, {
        headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
      });

      if (!response.ok) {
        handleUnauthorized(response.status, 'Season fetch');
        console.error(`[API] Seasons fetch failed: ${response.status}`);
        // Fallback to search for seasons
        const searchResponse = await fetch(`/api/emby/search?parentId=${seriesId}&includeItemTypes=Season`, {
          headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
        });

        if (!searchResponse.ok) {
          handleUnauthorized(searchResponse.status, 'Season fallback search');
        }

        if (searchResponse.ok) {
          const fallbackPayload = (await searchResponse.json()) as unknown;
          const seasons = Array.isArray(fallbackPayload) ? (fallbackPayload as SeasonInfo[]) : [];
          console.log(`[API] Found ${seasons.length} seasons via search`);
          return seasons;
        }
        throw new Error('Failed to fetch seasons');
      }

      const seasons = (await response.json()) as SeasonInfo[];
      console.log(`[API] Fetched ${seasons.length} seasons`);
      return seasons;
    } catch (error) {
      console.error('[API] Seasons error:', error);
      throw error;
    }
  },

  async getSeriesStorageStatus(seriesId: string): Promise<SeriesStorageStatus> {
    console.log(`[API] Fetching storage status for series: ${seriesId}`);
    try {
      const response = await fetch(`/api/content/series/${seriesId}/storage-status`, {
        headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
      });

      if (!response.ok) {
        handleUnauthorized(response.status, 'Series storage status');
        console.error(`[API] Storage status fetch failed: ${response.status}`);
        throw new Error('Failed to fetch storage status');
      }

      const payload = (await response.json()) as SeriesStorageStatus;
      console.log(`[API] Storage status received for series ${seriesId}`);
      return payload;
    } catch (error) {
      console.error('[API] Storage status error:', error);
      throw error;
    }
  },

  async checkEmby2Status(itemIds: string[], seriesName?: string): Promise<Record<string, boolean>> {
    console.log(`[API] Checking Emby 2 status for ${itemIds.length} items${seriesName ? ` (series: ${seriesName})` : ''}`);
    try {
      const response = await fetch('/api/emby2/check-items', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ itemIds, seriesName })
      });

      if (!response.ok) {
        handleUnauthorized(response.status, 'Emby2 status');
        console.warn(`[API] Emby 2 check failed: ${response.status}`);
        return {};
      }

      const status = (await response.json()) as Record<string, boolean>;
      console.log(`[API] Emby 2 status received for ${Object.keys(status).length} items`);
      return status;
    } catch (error) {
      console.error('[API] Emby 2 check error:', error);
      return {};
    }
  },

  async downloadItems(items: DownloadCandidate[], targetDrive: string): Promise<DownloadBatchResult> {
    console.log(`[API] Initiating download for ${items.length} items to ${targetDrive}`);
    try {
      const response = await fetch('/api/downloads/batch', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ items, targetDrive })
      });

      if (!response.ok) {
        handleUnauthorized(response.status, 'Download initiation');
        const error = await response.json();
        throw new Error(error.error || 'Failed to initiate downloads');
      }

      const result = (await response.json()) as DownloadBatchResult;
      console.log(`[API] Download initiated: ${result.message}`);
      return result;
    } catch (error) {
      console.error('[API] Download error:', error);
      throw error;
    }
  }
};

type ContentSearchItem = ContentSearchResult & {
  emby1_item_id?: string;
  id?: string;
  LibraryId?: string | null;
  library_id?: string | null;
  SeriesId?: string;
  series_id?: string;
  ParentSeriesId?: string;
  CollectionId?: string;
  PreferredDrive?: string | null;
};

type DisplayItem = (ContentSearchItem & { Type?: string }) | (LatestMovie & { Type?: string });

interface DownloadCandidate extends Record<string, unknown> {
  Id?: string;
  id?: string;
  emby1_item_id?: string;
  Type: string;
  Name?: string;
  SeriesName?: string;
  SeriesId?: string;
  ParentIndexNumber?: number;
  IndexNumber?: number;
  LibraryId?: string | null;
  library_id?: string | null;
  PreferredDrive?: string | null;
}

interface DownloadBatchResult {
  message?: string;
}

interface DownloadBatchRequest {
  items: DownloadCandidate[];
  targetDrive: string;
}

const normalizeString = (value: unknown): string | undefined => {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
};

const resolveDisplayItemId = (item: DisplayItem): string | undefined => {
  const record = item as ContentSearchItem;
  return (
    normalizeString(record.emby1_item_id) ||
    normalizeString(record.Id) ||
    normalizeString(record.id)
  );
};

const findDisplayItemById = (items: DisplayItem[], id: string): DisplayItem | undefined =>
  items.find((candidate) => resolveDisplayItemId(candidate) === id);

interface SeasonInfo {
  Id: string;
  Name: string;
  IndexNumber: number;
  ChildCount?: number;
  PremiereDate?: string;
  isOnEmby2?: boolean;
  LibraryId?: string | null;
  library_id?: string | null;
  SeriesId?: string;
  series_id?: string;
}

interface EpisodeStorageInfo {
  episodeId: string;
  episodeName: string;
  episodeIndex: number | null;
  matchIndex: number | null;
  seasonId?: string;
  status: 'present' | 'missing' | 'emby2';
  existsOnEmby2?: boolean;
  availableOnEmby2?: boolean;
  runtimeTicks?: number | null;
  emby1Path?: string | null;
  localFile: {
    path: string | null;
    drivePath: string | null;
    driveName: string | null;
    size?: number | null;
    downloadedAt?: string | null;
    jobId?: string;
  } | null;
  recommendation: {
    drivePath: string | null;
    driveName: string | null;
    isMounted: boolean;
  };
}

interface SeasonStorageInfo {
  seasonId: string;
  seasonNumber: number;
  seasonName: string;
  totalEpisodes: number;
  presentCount: number;
  missingCount: number;
  missingLocalOnlyCount: number;
  emby2OnlyCount: number;
  recommendedDrive: {
    drivePath: string | null;
    driveName: string | null;
    isMounted: boolean;
  };
  episodes: EpisodeStorageInfo[];
}

interface SeriesPreferredDrive {
  drivePath: string | null;
  driveName: string | null;
  isMounted: boolean;
  info?: Record<string, unknown> | null;
}

interface SeriesStorageStatus {
  seriesId: string;
  seriesName: string;
  libraryId: string | null;
  preferredDrive: SeriesPreferredDrive;
  libraryMappings: Array<Record<string, unknown>>;
  stats: {
    totalEpisodes: number;
    presentEpisodes: number;
    missingEpisodes: number;
  };
  seasons: SeasonStorageInfo[];
  notifications: string[];
  emby2Locations: Array<{
    path: string;
    episodeCount: number;
    seasons: number[];
  }>;
}

const EnhancedContentPageFixed: React.FC = () => {
  const queryClient = useQueryClient();
  const [searchQuery, setSearchQuery] = useState('');
  const [contentType, setContentType] = useState<'movies' | 'series' | 'both'>('movies');
  const [showLibrarySettings, setShowLibrarySettings] = useState(false);
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
  const [expandedSeries, setExpandedSeries] = useState<Set<string>>(new Set());
  const [seriesSeasons, setSeriesSeasons] = useState<Map<string, SeasonInfo[]>>(new Map());
  const [seriesStorage, setSeriesStorage] = useState<Map<string, SeriesStorageStatus>>(new Map());
  const [loadingSeasons, setLoadingSeasons] = useState<Set<string>>(new Set());
  const [seriesNames, setSeriesNames] = useState<Map<string, string>>(new Map()); // Track series names for status checks
  const [pendingDownloadItems, setPendingDownloadItems] = useState<DownloadCandidate[]>([]);
  const [recommendedDrivePath, setRecommendedDrivePath] = useState<string | null>(null);
  const [showDriveSelection, setShowDriveSelection] = useState(false);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const formatEpisodeNumber = (value: number | null | undefined) => {
    if (typeof value === 'number' && !Number.isNaN(value)) {
      return value.toString().padStart(2, '0');
    }
    return '??';
  };

  // Real API queries
  const { data: latestMovies, isLoading: moviesLoading, error: moviesError } = useQuery<LatestMovie[]>({
    queryKey: ['latestMovies'],
    queryFn: api.getLatestMovies,
    retry: 1,
    refetchOnWindowFocus: false,
    enabled: contentType === 'movies' && searchQuery.length <= 2,
    onError: (error) => console.error('[Query] Movies error:', error)
  });

  const { data: searchResults, isLoading: searchLoading, error: searchError } = useQuery<ContentSearchItem[]>({
    queryKey: ['contentSearch', searchQuery, contentType],
    queryFn: () => api.searchContent(searchQuery, contentType),
    retry: 1,
    refetchOnWindowFocus: false,
    enabled: searchQuery.length > 2,
    onError: (error) => console.error('[Query] Search error:', error)
  });

  // Download mutation
  const downloadMutation = useMutation<DownloadBatchResult, Error, DownloadBatchRequest>({
    mutationFn: ({ items, targetDrive }) =>
      api.downloadItems(items, targetDrive),
    onSuccess: () => {
      console.log('[Download] Success');
      setSelectedItems(new Set());
      setShowDriveSelection(false);
      setPendingDownloadItems([]);
      setRecommendedDrivePath(null);
      alert('Downloads initiated successfully!');
    },
    onError: (error) => {
      console.error('[Download] Failed:', error);
      alert(`Failed to initiate downloads: ${error.message}`);
    }
  });

  const syncLatestMutation = useMutation<{ message?: string }, Error, void>({
    mutationFn: () => api.syncLatestMovies(),
    onMutate: () => {
      setSyncStatus(null);
      setSyncError(null);
    },
    onSuccess: (data) => {
      setSyncStatus(data?.message || 'Latest movies synced successfully');
      queryClient.invalidateQueries({ queryKey: ['latestMovies'] });
    },
    onError: (error) => {
      console.error('[Sync Latest] Failed:', error);
      setSyncError(error.message || 'Failed to sync latest movies');
    }
  });

  // Remove the automatic status check that was overriding with incorrect data
  // Status is now only checked when series is expanded with the correct series name

  const getDisplayItems = (): DisplayItem[] => {
    if (searchQuery.length > 2) {
      return (searchResults ?? []) as DisplayItem[];
    }
    if (contentType === 'movies') {
      return (latestMovies ?? []) as DisplayItem[];
    }
    return [];
  };

  const displayItems = getDisplayItems();

  const handleItemSelection = (itemId: string) => {
    console.log(`[Selection] Toggling item: ${itemId}`);
    const newSelected = new Set(selectedItems);
    if (newSelected.has(itemId)) {
      newSelected.delete(itemId);
    } else {
      newSelected.add(itemId);
    }
    setSelectedItems(newSelected);
  };

  const handleSeriesExpansion = async (seriesId: string, seriesName: string) => {
    console.log(`[Expansion] Toggling series: ${seriesName} (${seriesId})`);
    const newExpanded = new Set(expandedSeries);

    if (newExpanded.has(seriesId)) {
      newExpanded.delete(seriesId);
      setExpandedSeries(newExpanded);
      return;
    }

    try {
      newExpanded.add(seriesId);
      setExpandedSeries(newExpanded);

      if (!seriesSeasons.has(seriesId)) {
        const newLoading = new Set(loadingSeasons);
        newLoading.add(seriesId);
        setLoadingSeasons(newLoading);

        const seasons = await api.getSeriesSeasons(seriesId);
        const newSeriesSeasons = new Map(seriesSeasons);
        newSeriesSeasons.set(seriesId, seasons);
        setSeriesSeasons(newSeriesSeasons);

        // Store series name for future status checks
        const newSeriesNames = new Map(seriesNames);
        newSeriesNames.set(seriesId, seriesName);
        setSeriesNames(newSeriesNames);

        // Check Emby 2 status for these seasons with series name
        const seasonIds = seasons.map((season) => season.Id);
        await api.checkEmby2Status(seasonIds, seriesName);

        newLoading.delete(seriesId);
        setLoadingSeasons(newLoading);
      }

      if (!seriesStorage.has(seriesId)) {
        try {
          const storageStatus = await api.getSeriesStorageStatus(seriesId);
          setSeriesStorage(prev => {
            const next = new Map(prev);
            next.set(seriesId, storageStatus);
            return next;
          });
        } catch (storageError) {
          console.error(`[Expansion] Failed to load storage status for ${seriesName}:`, storageError);
        }
      }
    } catch (error) {
      console.error(`[Expansion] Failed for ${seriesName}:`, error);
      newExpanded.delete(seriesId);
      setExpandedSeries(newExpanded);
      loadingSeasons.delete(seriesId);
      setLoadingSeasons(new Set(loadingSeasons));
    }
  };

  const handleDownloadSelected = () => {
    const itemsToDownload: DownloadCandidate[] = [];
    const preferredDriveCandidates: Array<string | null> = [];

    const selectedIds = Array.from(selectedItems);

    for (const id of selectedIds) {
      let item: DownloadCandidate | undefined;
      let preferredForItem: string | null = null;

      // 1. Check top-level display items (movies or series)
      const directMatch = findDisplayItemById(displayItems, id);
      if (directMatch) {
        const record = directMatch as ContentSearchItem;
        item = {
          ...record,
          Type: record.Type || 'Unknown',
        };
      }

      // 2. Check seasons belonging to expanded series
      if (!item) {
        for (const [seriesId, seasons] of seriesSeasons.entries()) {
          const seasonMatch = seasons.find((season) => season.Id === id);
          if (seasonMatch) {
            const seriesItem = findDisplayItemById(displayItems, seriesId);
            const seriesName = seriesItem?.Name || seriesNames.get(seriesId) || 'Unknown Series';
            const storageStatus = seriesStorage.get(seriesId);

            item = {
              ...seasonMatch,
              SeriesId: seriesId,
              SeriesName: seriesName,
              LibraryId: storageStatus?.libraryId || seasonMatch.LibraryId || seasonMatch.library_id || null,
              Type: 'Season'
            };

            const seasonStorage = storageStatus?.seasons.find((seasonStatus) => seasonStatus.seasonId === seasonMatch.Id);
            preferredForItem = seasonStorage?.recommendedDrive.drivePath || storageStatus?.preferredDrive?.drivePath || null;
            break;
          }
        }
      }

      // 3. Check for individual episodes within storage analysis
      if (!item) {
        outerEpisodeLoop: for (const [seriesKey, storage] of seriesStorage.entries()) {
          for (const seasonStatus of storage.seasons) {
            const episodeMatch = seasonStatus.episodes.find((ep) => ep.episodeId === id);
            if (episodeMatch) {
              const seriesItem = findDisplayItemById(displayItems, seriesKey);
              const seriesName = seriesItem?.Name || seriesNames.get(seriesKey) || storage.seriesName || 'Unknown Series';

              item = {
                Id: episodeMatch.episodeId,
                Name: episodeMatch.episodeName,
                Type: 'Episode',
                SeriesName: seriesName,
                SeriesId: storage.seriesId || seriesKey,
                ParentIndexNumber: seasonStatus.seasonNumber,
                IndexNumber: episodeMatch.matchIndex ?? episodeMatch.episodeIndex ?? undefined,
                ParentId: episodeMatch.seasonId || seasonStatus.seasonId,
                LibraryId: storage.libraryId,
                PreferredDrive: episodeMatch.recommendation.drivePath || storage.preferredDrive.drivePath || null
              };

              preferredForItem = typeof item.PreferredDrive === 'string' ? item.PreferredDrive : null;
              break outerEpisodeLoop;
            }
          }
        }
      }

      if (item) {
        if (item.Type === 'Series') {
          const candidateSeriesId = normalizeString(item.Id) || normalizeString(item.id) || normalizeString(item.emby1_item_id) || normalizeString(item.SeriesId);
          const storageStatus = candidateSeriesId ? seriesStorage.get(candidateSeriesId) : undefined;
          if (storageStatus) {
            preferredForItem = preferredForItem || storageStatus.preferredDrive?.drivePath || null;
            item = {
              ...item,
              LibraryId: storageStatus.libraryId || normalizeString(item.LibraryId) || normalizeString(item.library_id) || null
            };
          }
        } else if (item.Type === 'Season') {
          const seriesIdForSeason = normalizeString(item.SeriesId) || normalizeString((item as ContentSearchItem).series_id);
          const storageStatus = seriesIdForSeason ? seriesStorage.get(seriesIdForSeason) : undefined;
          if (storageStatus) {
            const seasonStorage = storageStatus.seasons.find((seasonStatus) => seasonStatus.seasonId === (item.Id || item.id || ''));
            preferredForItem = preferredForItem || seasonStorage?.recommendedDrive.drivePath || storageStatus.preferredDrive?.drivePath || null;
            item = {
              ...item,
              LibraryId: storageStatus.libraryId || normalizeString(item.LibraryId) || normalizeString(item.library_id) || null
            };
          }
        } else if (item.Type === 'Episode') {
          preferredForItem = preferredForItem || (typeof item.PreferredDrive === 'string' ? item.PreferredDrive : null);
        }

        if (preferredForItem) {
          preferredDriveCandidates.push(preferredForItem);
        }

        const itemWithDrive: DownloadCandidate = preferredForItem ? { ...item, PreferredDrive: preferredForItem } : item;
        itemsToDownload.push(itemWithDrive);
      } else {
        itemsToDownload.push({ Id: id, Type: 'Unknown' });
      }
    }

    console.log(`[Download] Preparing ${itemsToDownload.length} items:`, itemsToDownload);
    setPendingDownloadItems(itemsToDownload);

    if (preferredDriveCandidates.length > 0) {
      const driveTally = preferredDriveCandidates.reduce<Record<string, number>>((acc, drive) => {
        const key = drive ?? '';
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {});
      const sortedDrives = Object.entries(driveTally).sort((a, b) => b[1] - a[1]);
      setRecommendedDrivePath(sortedDrives[0][0] || null);
    } else {
      setRecommendedDrivePath(null);
    }

    setShowDriveSelection(true);
  };

  const handleDriveSelected = (targetDrive: string) => {
    console.log(`[Download] Selected drive: ${targetDrive}`);
    downloadMutation.mutate({ items: pendingDownloadItems, targetDrive });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900">Enhanced Content Library</h1>
        <div className="flex items-center gap-4">
          <button
            onClick={() => setShowLibrarySettings(true)}
            className="btn btn-secondary flex items-center gap-2"
          >
            <Settings className="h-4 w-4" />
            Library Settings
          </button>
          <button
            onClick={() => syncLatestMutation.mutate()}
            disabled={syncLatestMutation.isPending}
            className="btn btn-primary flex items-center gap-2"
          >
            {syncLatestMutation.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            {syncLatestMutation.isPending ? 'Syncing...' : 'Sync Latest'}
          </button>
        </div>
      </div>

      {(syncStatus || syncError) && (
        <div
          className={`rounded-lg border px-4 py-2 text-sm ${
            syncError
              ? 'border-red-200 bg-red-50 text-red-700'
              : 'border-green-200 bg-green-50 text-green-700'
          }`}
        >
          {syncError || syncStatus}
        </div>
      )}

      {/* Search and Filters */}
      <div className="card">
        <div className="space-y-4">
          {/* Content Type Selector */}
          <div className="flex items-center gap-4">
            <span className="text-sm font-medium text-gray-700">Content Type:</span>
            <div className="flex items-center gap-2">
              {[
                { value: 'movies' as const, label: 'Movies', icon: Film },
                { value: 'series' as const, label: 'Series', icon: Tv },
                { value: 'both' as const, label: 'Both', icon: null }
              ].map(({ value, label, icon: Icon }) => (
                <button
                  key={value}
                  onClick={() => {
                    console.log(`[UI] Switching to ${value} mode`);
                    setContentType(value);
                  }}
                  className={`flex items-center gap-1 px-3 py-1 rounded-full text-sm font-medium transition-colors ${
                    contentType === value
                      ? 'bg-primary-100 text-primary-800 border border-primary-200'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  {Icon && <Icon className="h-3 w-3" />}
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Search Bar */}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" />
            <input
              type="text"
              placeholder={`Search for ${contentType === 'both' ? 'content' : contentType}...`}
              value={searchQuery}
              onChange={(e) => {
                console.log(`[Search] Query: "${e.target.value}"`);
                setSearchQuery(e.target.value);
              }}
              className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent"
            />
          </div>

          <div className="flex items-center justify-between text-sm text-gray-600">
            <span>
              {searchQuery.length > 2
                ? `Search results for "${searchQuery}"`
                : 'Latest content from your libraries'}
            </span>
            {selectedItems.size > 0 && (
              <button
                onClick={handleDownloadSelected}
                disabled={downloadMutation.isPending}
                className="btn btn-success btn-sm flex items-center gap-2"
              >
                {downloadMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                Download Selected ({selectedItems.size})
              </button>
            )}
          </div>

          {/* Error Display */}
          {(moviesError || searchError) && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-3">
              <div className="flex items-center gap-2 text-red-700">
                <AlertCircle className="h-4 w-4" />
                <span className="text-sm">Error loading content. Check console for details.</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Content Display */}
      {searchLoading || moviesLoading ? (
        <div className="card">
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-8 w-8 animate-spin text-primary-600" />
          </div>
        </div>
      ) : displayItems.length > 0 ? (
        <div className="space-y-4">
          <h2 className="text-lg font-semibold">
            {searchQuery.length > 2 ? `Search Results (${displayItems.length})` : `Latest Content (${displayItems.length})`}
          </h2>

          <div className="grid gap-4">
            {displayItems.map((item) => {
              const record = item as ContentSearchItem;
              const movie = item as LatestMovie;
              const itemId = resolveDisplayItemId(item) ?? (typeof movie.id === 'number' ? String(movie.id) : undefined);
              if (!itemId) {
                return null;
              }

              const itemName = record.Name ?? movie.name ?? 'Unknown';
              const itemType = record.Type ?? 'Movie';
              const productionYear = record.ProductionYear ?? (movie.premiere_date ? movie.premiere_date.substring(0, 4) : undefined);
              const genres = Array.isArray(record.Genres) ? record.Genres : [];
              const overview = typeof record.Overview === 'string' ? record.Overview : '';
              const runTimeTicks = (record as { RunTimeTicks?: number }).RunTimeTicks;
              const runTime = typeof runTimeTicks === 'number' ? Math.round(runTimeTicks / 600000000) : null;
              const communityRating = typeof record.CommunityRating === 'number' ? record.CommunityRating : undefined;
              const criticRating = (record as { CriticRating?: number }).CriticRating;
              const isExpanded = expandedSeries.has(itemId);
              const seasons = seriesSeasons.get(itemId) ?? [];
              const isLoadingSeasons = loadingSeasons.has(itemId);
              const isOnEmby2Movie = Boolean(
                record.is_on_emby2 ?? (record as { isOnEmby2?: boolean }).isOnEmby2 ?? movie.is_on_emby2
              );
              const storageStatus = seriesStorage.get(itemId);

              return (
                <div key={itemId}>
                  {/* Main Item Card */}
                  <div className="card">
                    <div className="flex items-start gap-4">
                      {/* Selection/Expansion Control */}
                      <div className="flex-shrink-0 mt-1">
                        {itemType === 'Series' ? (
                          <button
                            onClick={() => handleSeriesExpansion(itemId, itemName)}
                            className="w-5 h-5 flex items-center justify-center text-primary-600 hover:text-primary-700"
                          >
                            {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                          </button>
                        ) : (
                          <input
                            type="checkbox"
                            checked={selectedItems.has(itemId)}
                            onChange={() => handleItemSelection(itemId)}
                            disabled={isOnEmby2Movie}
                            className="w-5 h-5 text-primary-600 rounded focus:ring-primary-500 disabled:opacity-50"
                          />
                        )}
                      </div>

                      {/* Item Image */}
                      <div className="flex-shrink-0 w-24 h-36 bg-gray-200 rounded-lg overflow-hidden relative shadow-md">
                        <img
                          src={`/api/movies/image/${itemId}/Primary?width=200&height=300&quality=85`}
                          alt={`${itemName} poster`}
                          className="w-full h-full object-cover"
                          onError={(e) => {
                            const target = e.target as HTMLImageElement;
                            target.style.display = 'none';
                            const parent = target.parentElement;
                            if (parent) {
                              parent.innerHTML = `<div class="absolute inset-0 flex items-center justify-center bg-gray-200">
                                ${itemType === 'Series' ? '<svg class="h-8 w-8 text-gray-400" fill="currentColor" viewBox="0 0 24 24"><path d="M21 3H3c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h5v2h8v-2h5c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 12H3V5h18v10z"/></svg>' : '<svg class="h-8 w-8 text-gray-400" fill="currentColor" viewBox="0 0 24 24"><path d="M18 4l2 4h-3l-2-4h-2l2 4h-3l-2-4H8l2 4H7L5 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V4h-4z"/></svg>'}
                              </div>`;
                            }
                          }}
                        />
                      </div>

                      {/* Item Details */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between">
                          <div className="flex-1">
                            <div className="flex items-center gap-2 mb-1 flex-wrap">
                              <h3 className="font-semibold text-gray-900 text-lg">{itemName}</h3>
                              <span className={`inline-flex items-center px-2 py-1 rounded-full text-xs font-medium ${
                                itemType === 'Series' ? 'bg-purple-100 text-purple-800' : 'bg-blue-100 text-blue-800'
                              }`}>
                                {itemType === 'Series' ? <Tv className="h-3 w-3 mr-1" /> : <Film className="h-3 w-3 mr-1" />}
                                {itemType}
                              </span>
                              {itemType !== 'Series' && isOnEmby2Movie && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700">
                                  <CheckCircle className="h-3 w-3" />
                                  On Emby 2
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-4 mt-2 text-sm text-gray-600">
                              {productionYear && <span>{productionYear}</span>}
                              {runTime && <span>{runTime} min</span>}
                              {communityRating && (
                                <span className="flex items-center gap-1">
                                  ⭐ {communityRating.toFixed(1)}
                                </span>
                              )}
                              {criticRating && (
                                <span className="text-green-600">
                                  🍅 {criticRating}%
                                </span>
                              )}
                              {genres.length > 0 && (
                                <span>{genres.slice(0, 2).join(', ')}</span>
                              )}
                            </div>

                            {overview && (
                              <p className="text-sm text-gray-600 mt-2 line-clamp-2">
                                {overview.substring(0, 200)}...
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Seasons Display for Expanded Series */}
                  {itemType === 'Series' && isExpanded && (
                    <div className="mt-4 bg-gray-50 rounded-lg p-4 space-y-4">
                      {storageStatus && (
                        <div className="space-y-3 text-xs text-gray-600">
                          {storageStatus.notifications.length > 0 && (
                            <div className="rounded-md border border-yellow-200 bg-yellow-50 p-3 space-y-1 text-yellow-800">
                              {storageStatus.notifications.map((note: string, noteIndex: number) => (
                                <div key={noteIndex} className="flex items-start gap-2">
                                  <AlertCircle className="h-4 w-4 mt-0.5" />
                                  <span>{note}</span>
                                </div>
                              ))}
                            </div>
                          )}

                          <div className="grid gap-3 md:grid-cols-2">
                            <div>
                              <div className="font-semibold text-gray-700">Episode Coverage</div>
                              <div className="mt-1 space-y-1">
                                <div>
                                  <span className="text-sm text-gray-800 font-medium">{storageStatus.stats.presentEpisodes}</span>
                                  <span className="text-sm text-gray-500"> / {storageStatus.stats.totalEpisodes} present locally</span>
                                </div>
                                {storageStatus.stats.emby2Episodes > 0 && (
                                  <div className="text-xs text-green-600">
                                    Available on Emby 2: {storageStatus.stats.emby2Episodes}
                                  </div>
                                )}
                                {storageStatus.stats.missingEpisodes > 0 ? (
                                  <div className="text-xs text-red-600">
                                    Missing {storageStatus.stats.missingEpisodes} episode{storageStatus.stats.missingEpisodes === 1 ? '' : 's'}
                                  </div>
                                ) : (
                                  <div className="text-xs text-green-600">All required episodes accounted for.</div>
                                )}
                              </div>
                            </div>
                            <div>
                              <div className="font-semibold text-gray-700">Preferred Drive</div>
                              <div className="mt-1 text-sm text-gray-800">
                                {storageStatus.preferredDrive.driveName || storageStatus.preferredDrive.drivePath || 'Not set'}
                              </div>
                              <div className={`text-xs mt-1 ${storageStatus.preferredDrive.isMounted ? 'text-green-600' : 'text-yellow-600'}`}>
                                {storageStatus.preferredDrive.isMounted ? 'Mounted and writable' : 'Not currently mounted'}
                              </div>
                            </div>
                          </div>

                          {storageStatus.emby2Locations.length > 0 && (
                            <div>
                              <div className="font-semibold text-gray-700">Emby 2 Locations</div>
                              <ul className="mt-1 space-y-1 text-gray-500">
                                {storageStatus.emby2Locations.slice(0, 3).map((location, locationIndex) => (
                                  <li key={`${location.path}-${locationIndex}`} className="truncate">
                                    <span className="font-mono">{location.path}</span>
                                    <span className="ml-2">— {location.episodeCount} file{location.episodeCount === 1 ? '' : 's'}</span>
                                    {location.seasons.length > 0 && (
                                      <span className="ml-2 text-gray-400">Seasons {location.seasons.join(', ')}</span>
                                    )}
                                  </li>
                                ))}
                                {storageStatus.emby2Locations.length > 3 && (
                                  <li className="text-gray-400">+ {storageStatus.emby2Locations.length - 3} more storage location(s)</li>
                                )}
                              </ul>
                            </div>
                          )}
                        </div>
                      )}

                      <div>
                        <h4 className="font-medium text-gray-900 mb-3">Available Seasons</h4>
                        {isLoadingSeasons ? (
                          <div className="text-sm text-gray-500">
                            <Loader2 className="h-4 w-4 animate-spin inline mr-2" />
                            Loading seasons...
                          </div>
                        ) : seasons.length > 0 ? (
                          <div className="space-y-3">
                            {seasons.map((season) => {
                              const seasonRecord = season as SeasonInfo;
                              const seasonId = seasonRecord.Id;
                              const seasonName = seasonRecord.Name || `Season ${seasonRecord.IndexNumber ?? '?'}`;
                              const episodeCount = seasonRecord.ChildCount || 0;
                              const seasonStatus = storageStatus?.seasons.find((s) => s.seasonId === seasonId);
                              const missingCount = seasonStatus?.missingCount ?? 0;
                              const missingLocalOnlyCount = seasonStatus?.missingLocalOnlyCount ?? missingCount;
                              const missingEpisodes = seasonStatus?.episodes.filter(ep => ep.status === 'missing' || ep.status === 'emby2') || [];
                              const presentEpisodes = seasonStatus?.episodes.filter(ep => ep.status === 'present') || [];
                              const recommended = seasonStatus?.recommendedDrive;
                              const disableSeasonSelection = missingLocalOnlyCount <= 0;

                              return (
                                <div key={seasonId} className="bg-white rounded-lg border">
                                  <div className="flex items-center justify-between px-3 py-3 border-b">
                                    <div className="flex items-center gap-3">
                                      <input
                                        type="checkbox"
                                        checked={selectedItems.has(seasonId)}
                                        onChange={() => handleItemSelection(seasonId)}
                                        disabled={disableSeasonSelection}
                                        className="w-4 h-4 text-primary-600 rounded focus:ring-primary-500 disabled:opacity-50"
                                      />
                                      <div>
                                        <div className="font-medium text-sm text-gray-900">{seasonName}</div>
                                        <div className="text-xs text-gray-500">{episodeCount} episodes</div>
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-2 text-xs">
                                      {seasonStatus ? (
                                        <div className="text-gray-500">
                                          {seasonStatus.presentCount}/{seasonStatus.totalEpisodes} on storage
                                        </div>
                                      ) : (
                                        <div className="text-gray-400">Comparing...</div>
                                      )}
                                    </div>
                                  </div>

                                  <div className="px-3 py-3 space-y-3 text-sm text-gray-600">
                                    {seasonStatus ? (
                                      <>
                                        <div className="flex flex-wrap items-center gap-3 text-xs">
                                         <span className="text-gray-700">
                                           Present: <span className="font-semibold text-gray-900">{seasonStatus.presentCount}</span>
                                          </span>
                                          <span className={missingCount > 0 ? 'text-red-600 font-medium' : 'text-green-600'}>
                                            Missing (total): {missingCount}
                                          </span>
                                          {missingLocalOnlyCount > 0 && (
                                            <span className="text-red-500">
                                              Missing locally: {missingLocalOnlyCount}
                                            </span>
                                          )}
                                          {seasonStatus?.emby2OnlyCount > 0 && (
                                            <span className="text-green-600 font-medium">
                                              Available on Emby 2: {seasonStatus.emby2OnlyCount}
                                            </span>
                                          )}
                                          {recommended && (
                                            <span className="text-gray-500">
                                              Recommended drive: {recommended.driveName || recommended.drivePath || 'Not set'}
                                              {!recommended.isMounted && (
                                                <span className="ml-2 inline-flex items-center gap-1 text-yellow-600">
                                                  <AlertCircle className="h-3 w-3" /> Mount required
                                                </span>
                                              )}
                                            </span>
                                          )}
                                        </div>

                                        {missingEpisodes.length > 0 ? (
                                          <div className="space-y-2">
                                            <div className="text-xs font-semibold text-red-600 uppercase tracking-wide">Missing Episodes</div>
                                            <div className="space-y-1">
                                              {missingEpisodes.map((episode) => {
                                                const isSelected = selectedItems.has(episode.episodeId);
                                                const isOnEmby2Episode = episode.status === 'emby2';
                                                return (
                                                  <label
                                                    key={episode.episodeId}
                                                    className={`flex items-start gap-3 rounded border px-3 py-2 ${
                                                      episode.recommendation.isMounted
                                                        ? 'border-gray-200 bg-gray-50'
                                                        : 'border-yellow-200 bg-yellow-50'
                                                    }`}
                                                  >
                                                    <input
                                                      type="checkbox"
                                                      checked={isSelected}
                                                      onChange={() => handleItemSelection(episode.episodeId)}
                                                      disabled={isOnEmby2Episode}
                                                      className="mt-1 h-4 w-4 text-primary-600 rounded focus:ring-primary-500 disabled:opacity-50"
                                                    />
                                                    <div className="flex-1">
                                                      <div className="flex items-center justify-between text-sm text-gray-800">
                                                        <span>
                                                          Episode {formatEpisodeNumber(episode.episodeIndex)}: {episode.episodeName}
                                                        </span>
                                                        <div className="flex items-center gap-2">
                                                          {isOnEmby2Episode && (
                                                            <span className="inline-flex items-center gap-1 text-xs text-green-600">
                                                              <CheckCircle className="h-3 w-3" /> On Emby 2
                                                            </span>
                                                          )}
                                                          {!episode.recommendation.isMounted && !isOnEmby2Episode && (
                                                            <span className="inline-flex items-center gap-1 text-xs text-yellow-700">
                                                              <AlertCircle className="h-3 w-3" /> Mount drive
                                                            </span>
                                                          )}
                                                        </div>
                                                      </div>
                                                      <div className="text-xs text-gray-500 mt-1">
                                                        Recommended drive: {episode.recommendation.driveName || episode.recommendation.drivePath || 'Not set'}
                                                      </div>
                                                    </div>
                                                  </label>
                                                );
                                              })}
                                            </div>
                                          </div>
                                        ) : (
                                          <div className="text-xs text-green-600">No missing episodes detected.</div>
                                        )}

                                        {presentEpisodes.length > 0 && (
                                          <details className="text-xs text-gray-500">
                                            <summary className="cursor-pointer select-none">Show stored episodes</summary>
                                            <ul className="mt-1 space-y-1">
                                              {presentEpisodes.slice(0, 5).map((episode) => (
                                                <li key={episode.episodeId} className="flex justify-between gap-2">
                                                  <span>
                                                    Ep {formatEpisodeNumber(episode.episodeIndex)}: {episode.episodeName}
                                                  </span>
                                                  <span className="text-gray-400 truncate">
                                                    {episode.localFile?.driveName || episode.localFile?.drivePath || 'Unknown drive'}
                                                  </span>
                                                </li>
                                              ))}
                                              {presentEpisodes.length > 5 && (
                                                <li className="text-gray-400">+ {presentEpisodes.length - 5} more stored episode(s)</li>
                                              )}
                                            </ul>
                                          </details>
                                        )}
                                      </>
                                    ) : (
                                      <div className="text-xs text-gray-400">Storage details loading...</div>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="text-sm text-gray-500">
                            No seasons found
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="card">
          <div className="text-center py-8">
            {contentType === 'series' ? (
              <Tv className="h-12 w-12 text-gray-400 mx-auto mb-4" />
            ) : (
              <Film className="h-12 w-12 text-gray-400 mx-auto mb-4" />
            )}
            <p className="text-gray-600 mb-2">
              {searchQuery.length > 2
                ? `No ${contentType} found matching your search.`
                : contentType === 'series'
                ? 'Use the search box above to find series from Emby 1'
                : `No movies available.`}
            </p>
            {contentType === 'series' && !searchQuery && (
              <p className="text-sm text-gray-500 mt-2">
                Series are only available through search. Try searching for "Mountain Men" or other series titles.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Library Settings Modal */}
      {showLibrarySettings && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg p-6 w-full max-w-md">
            <h2 className="text-lg font-semibold mb-4">Configure Movie Libraries</h2>
            <p className="text-gray-600 mb-4">
              Enhanced Content Page with full metadata and season support
            </p>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setShowLibrarySettings(false)}
                className="btn btn-secondary"
              >
                Cancel
              </button>
              <button
                onClick={() => setShowLibrarySettings(false)}
                className="btn btn-primary"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Drive Selection Dialog */}
      <DriveSelectionDialog
        isOpen={showDriveSelection}
        defaultDrivePath={recommendedDrivePath || undefined}
        onClose={() => {
          setShowDriveSelection(false);
          setPendingDownloadItems([]);
          setRecommendedDrivePath(null);
        }}
        onConfirm={handleDriveSelected}
        itemCount={pendingDownloadItems.length}
        itemType={(() => {
          if (pendingDownloadItems.some(item => item.Type === 'Series')) {
            return 'series';
          }
          if (pendingDownloadItems.some(item => item.Type === 'Season')) {
            return 'seasons';
          }
          if (pendingDownloadItems.some(item => item.Type === 'Episode')) {
            return 'episodes';
          }
          return 'movies';
        })()}
      />
    </div>
  );
};

export default EnhancedContentPageFixed;

import React, { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Search,
  Film,
  Tv,
  Settings,
  RefreshCw,
  Download,
  Loader2,
  ChevronDown,
  ChevronRight
} from 'lucide-react';

// API functions for content and series management
const api = {
  async getLatestMovies() {
    const response = await fetch('/api/movies/latest', {
      headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
    });
    if (!response.ok) throw new Error('Failed to fetch movies');
    return response.json();
  },

  async searchContent(query: string, contentType?: string) {
    // Use Emby search for live content search
    const response = await fetch(`/api/emby/search?query=${encodeURIComponent(query)}`, {
      headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
    });
    if (!response.ok) throw new Error('Failed to search content');
    const results = await response.json();

    // Filter by content type if specified
    if (contentType && contentType !== 'both') {
      return results.filter((item: any) => {
        const itemType = item.Type?.toLowerCase();
        return contentType === 'movies' ? itemType === 'movie' : itemType === 'series';
      });
    }
    return results;
  },

  async getSeriesSeasons(seriesId: string) {
    const response = await fetch(`/api/content/series/${seriesId}/seasons`, {
      headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
    });
    if (!response.ok) throw new Error('Failed to fetch seasons');
    return response.json();
  },

  async checkSeriesSeasons(seriesName: string, seasons: any[]) {
    const response = await fetch('/api/emby/series/check-seasons', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${localStorage.getItem('token')}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ seriesName, seasons })
    });
    if (!response.ok) throw new Error('Failed to check series seasons');
    return response.json();
  },

  async getLibraries() {
    const response = await fetch('/api/movies/libraries', {
      headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
    });
    if (!response.ok) throw new Error('Failed to fetch libraries');
    return response.json();
  }
};

const EnhancedContentPageWorking: React.FC = () => {
  const [contentType, setContentType] = useState<'movies' | 'series' | 'both'>('movies');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
  const [selectedSeasons, setSelectedSeasons] = useState<Map<string, Set<string>>>(new Map());
  const [expandedSeries, setExpandedSeries] = useState<Set<string>>(new Set());
  const [seriesSeasons, setSeriesSeasons] = useState<Map<string, any[]>>(new Map());
  const [seasonStatus, setSeasonStatus] = useState<Map<string, any[]>>(new Map());
  const [showLibrarySettings, setShowLibrarySettings] = useState(false);

  // Movies query - only show movies when movies selected and not searching
  const { data: latestMovies, isLoading: moviesLoading, error: moviesError } = useQuery({
    queryKey: ['latestMovies'],
    queryFn: api.getLatestMovies,
    retry: false,
    refetchOnWindowFocus: false,
    enabled: contentType === 'movies' && searchQuery.length <= 2
  });

  // Live search query - works for both movies and series
  const { data: searchResults, isLoading: searchLoading } = useQuery({
    queryKey: ['contentSearch', searchQuery, contentType],
    queryFn: () => api.searchContent(searchQuery, contentType),
    retry: false,
    refetchOnWindowFocus: false,
    enabled: searchQuery.length > 2
  });

  // Determine what to display based on content type and search state
  const getDisplayItems = () => {
    if (searchQuery.length > 2) {
      return searchResults || [];
    }

    if (contentType === 'movies') {
      return latestMovies || [];
    }

    // For series mode without search, show empty state with search instruction
    return [];
  };

  const displayItems = getDisplayItems();

  const handleItemSelection = (itemId: string) => {
    const newSelected = new Set(selectedItems);
    if (newSelected.has(itemId)) {
      newSelected.delete(itemId);
    } else {
      newSelected.add(itemId);
    }
    setSelectedItems(newSelected);
  };

  const handleSeriesExpansion = async (seriesId: string, seriesName: string) => {
    const newExpanded = new Set(expandedSeries);

    if (newExpanded.has(seriesId)) {
      newExpanded.delete(seriesId);
      setExpandedSeries(newExpanded);
      return;
    }

    try {
      // Expand the series
      newExpanded.add(seriesId);
      setExpandedSeries(newExpanded);

      // Fetch seasons if not already loaded
      if (!seriesSeasons.has(seriesId)) {
        const seasons = await api.getSeriesSeasons(seriesId);
        const newSeriesSeasons = new Map(seriesSeasons);
        newSeriesSeasons.set(seriesId, seasons);
        setSeriesSeasons(newSeriesSeasons);

        // Check season status on Emby 2
        if (seasons.length > 0) {
          try {
            const seasonStatusData = await api.checkSeriesSeasons(seriesName, seasons);
            const newSeasonStatus = new Map(seasonStatus);
            newSeasonStatus.set(seriesId, seasonStatusData);
            setSeasonStatus(newSeasonStatus);
          } catch (error) {
            console.error('Failed to check season status:', error);
          }
        }
      }
    } catch (error) {
      console.error('Failed to load seasons:', error);
      // Remove from expanded if failed
      newExpanded.delete(seriesId);
      setExpandedSeries(newExpanded);
    }
  };

  const handleSeasonSelection = (seriesId: string, seasonId: string) => {
    const newSelectedSeasons = new Map(selectedSeasons);
    const currentSeasons = newSelectedSeasons.get(seriesId) || new Set();

    if (currentSeasons.has(seasonId)) {
      currentSeasons.delete(seasonId);
    } else {
      currentSeasons.add(seasonId);
    }

    if (currentSeasons.size === 0) {
      newSelectedSeasons.delete(seriesId);
    } else {
      newSelectedSeasons.set(seriesId, currentSeasons);
    }

    setSelectedSeasons(newSelectedSeasons);
  };

  const getItemMetadata = (item: any) => {
    try {
      return 'metadata' in item ? JSON.parse(item.metadata || '{}') : item;
    } catch {
      return {};
    }
  };

  const getTotalSelectedSeasons = () => {
    let total = 0;
    selectedSeasons.forEach(seasons => total += seasons.size);
    return total;
  };

  const renderSeasonItem = (season: any, seriesId: string, statusInfo: any) => {
    const seasonId = season.Id;
    const seasonName = season.Name || `Season ${season.IndexNumber}`;
    const episodeCount = season.ChildCount || 0;
    const isSelected = selectedSeasons.get(seriesId)?.has(seasonId) || false;
    const isOnEmby2 = statusInfo?.isOnEmby2 || false;

    return (
      <div key={seasonId} className="ml-8 p-3 bg-gray-50 rounded-lg border">
        <div className="flex items-center gap-3">
          <input
            type="checkbox"
            checked={isSelected}
            disabled={isOnEmby2}
            onChange={() => handleSeasonSelection(seriesId, seasonId)}
            className="w-4 h-4 text-primary-600 rounded focus:ring-primary-500 disabled:opacity-50"
          />
          <div className="flex-1">
            <div className="flex items-center gap-2">
              <span className="font-medium text-gray-900">{seasonName}</span>
              {isOnEmby2 && (
                <span className="px-2 py-1 bg-green-100 text-green-800 text-xs rounded-full">
                  On Emby 2
                </span>
              )}
            </div>
            <span className="text-sm text-gray-600">
              {episodeCount} episode{episodeCount !== 1 ? 's' : ''}
            </span>
          </div>
        </div>
      </div>
    );
  };

  const renderItem = (item: any) => {
    // Handle both cached movies and search results
    const itemId = item.emby1_item_id || item.Id || item.id;
    const itemName = item.name || item.Name || 'Unknown';
    const itemType = item.Type || (item.metadata ? JSON.parse(item.metadata || '{}').Type : 'Movie');
    const isSelected = selectedItems.has(itemId);
    const isExpanded = expandedSeries.has(itemId);
    const productionYear = item.ProductionYear || item.PremiereDate?.substring(0, 4) || '';
    const overview = item.Overview || '';
    const genres = item.Genres || [];

    const seasons = seriesSeasons.get(itemId) || [];
    const statusData = seasonStatus.get(itemId) || [];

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
                  checked={isSelected}
                  onChange={() => handleItemSelection(itemId)}
                  className="w-5 h-5 text-primary-600 rounded focus:ring-primary-500"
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
                <div className="flex items-center gap-2 mb-1">
                  <h3 className="font-semibold text-gray-900 text-lg">{itemName}</h3>
                  <span className={`inline-flex items-center px-2 py-1 rounded-full text-xs font-medium ${
                    itemType === 'Series' ? 'bg-purple-100 text-purple-800' : 'bg-blue-100 text-blue-800'
                  }`}>
                    {itemType === 'Series' ? <Tv className="h-3 w-3 mr-1" /> : <Film className="h-3 w-3 mr-1" />}
                    {itemType}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-4 mt-2 text-sm text-gray-600">
                  {productionYear && <span>{productionYear}</span>}
                  {genres.length > 0 && (
                    <span>{genres.slice(0, 2).join(', ')}</span>
                  )}
                </div>

                {overview && (
                  <p className="text-sm text-gray-600 mt-2 line-clamp-2">
                    {overview.substring(0, 150)}...
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Seasons Display (if expanded) */}
        {itemType === 'Series' && isExpanded && (
          <div className="mt-3 space-y-2">
            {seasons.length === 0 ? (
              <div className="ml-8 p-3 bg-gray-50 rounded-lg border">
                <div className="text-center text-gray-500">
                  <Loader2 className="h-4 w-4 animate-spin mx-auto mb-1" />
                  Loading seasons...
                </div>
              </div>
            ) : (
              seasons.map((season, index) => {
                const statusInfo = statusData.find((s: any) => s.seasonId === season.Id);
                return renderSeasonItem(season, itemId, statusInfo);
              })
            )}
          </div>
        )}
      </div>
    );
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
            className="btn btn-primary flex items-center gap-2"
          >
            <RefreshCw className="h-4 w-4" />
            Sync Latest
          </button>
        </div>
      </div>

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
                  onClick={() => setContentType(value)}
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
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent"
            />
          </div>

          <div className="flex items-center justify-between text-sm text-gray-600">
            <span>
              {searchQuery.length > 2
                ? `Search results for "${searchQuery}"`
                : 'Latest content from your libraries'}
            </span>
            {(selectedItems.size > 0 || getTotalSelectedSeasons() > 0) && (
              <button
                className="btn btn-success btn-sm flex items-center gap-2"
              >
                <Download className="h-4 w-4" />
                Download Selected ({selectedItems.size + getTotalSelectedSeasons()})
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Content Display */}
      {searchLoading || moviesLoading ? (
        <div className="card">
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-8 w-8 animate-spin text-primary-600" />
          </div>
        </div>
      ) : moviesError ? (
        <div className="card">
          <div className="text-center py-8">
            <p className="text-red-600 mb-2">Failed to load content</p>
            <p className="text-sm text-gray-600">{moviesError.message}</p>
          </div>
        </div>
      ) : displayItems && displayItems.length > 0 ? (
        <div className="space-y-4">
          <h2 className="text-lg font-semibold">
            {searchQuery.length > 2 ? `Search Results (${displayItems.length})` : `Latest Content (${displayItems.length})`}
          </h2>

          <div className="grid gap-4">
            {displayItems.map(renderItem)}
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
            {!searchQuery && contentType === 'movies' && (
              <button
                onClick={() => setShowLibrarySettings(true)}
                className="text-primary-600 hover:text-primary-700 underline"
              >
                Configure Movie Libraries
              </button>
            )}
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
              Library configuration functionality will be implemented here.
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
    </div>
  );
};

export default EnhancedContentPageWorking;
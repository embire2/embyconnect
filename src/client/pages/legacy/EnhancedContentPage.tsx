import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { 
  Search, 
  Film, 
  Tv,
  Settings, 
  RefreshCw,
  Download,
  CheckCircle,
  XCircle,
  Calendar,
  Star,
  Info,
  Loader2,
  AlertTriangle,
  Check,
  ImageIcon,
  ChevronDown,
  ChevronRight
} from 'lucide-react';
import { movieApi, contentApi, MovieLibrary, LatestMovie, ContentSearchResult } from '../lib/api';

const EnhancedContentPage: React.FC = () => {
  const queryClient = useQueryClient();
  const [showLibrarySettings, setShowLibrarySettings] = useState(false);
  const [showDriveSelection, setShowDriveSelection] = useState(false);
  const [contentType, setContentType] = useState<'movies' | 'series' | 'both'>('movies');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
  const [selectedDrive, setSelectedDrive] = useState<string>('');
  const [expandedSeries, setExpandedSeries] = useState<Set<string>>(new Set());
  const [seriesSeasons, setSeriesSeasons] = useState<Map<string, any[]>>(new Map());
  const [seasonStatus, setSeasonStatus] = useState<Map<string, any[]>>(new Map());
  const [movieStatus, setMovieStatus] = useState<Map<string, boolean>>(new Map());

  // Queries with proper error handling
  const { data: libraries, isLoading: librariesLoading, error: librariesError } = useQuery({
    queryKey: ['movieLibraries'],
    queryFn: movieApi.getLibraries,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const { data: latestMovies, isLoading: moviesLoading, refetch: refetchMovies, error: moviesError } = useQuery({
    queryKey: ['latestMovies'],
    queryFn: movieApi.getLatestMovies,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const { data: drives, error: drivesError } = useQuery({
    queryKey: ['drives'],
    queryFn: movieApi.getDrives,
    retry: false,
    refetchOnWindowFocus: false,
  });

  // Mutations
  const configureLibrariesMutation = useMutation({
    mutationFn: movieApi.configureLibraries,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['movieLibraries'] });
      setShowLibrarySettings(false);
    },
  });

  const syncMoviesMutation = useMutation({
    mutationFn: movieApi.syncLatestMovies,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['latestMovies'] });
    },
  });

  const downloadMoviesMutation = useMutation({
    mutationFn: ({ movies, drive }: { movies: string[], drive?: string }) => 
      movieApi.downloadMovies(movies, drive),
    onSuccess: () => {
      setSelectedMovies(new Set());
      queryClient.invalidateQueries({ queryKey: ['downloads'] });
    },
  });

  // Search functionality
  const { data: searchResults, isLoading: searchLoading } = useQuery({
    queryKey: ['contentSearch', searchQuery, contentType],
    queryFn: async () => {
      const results = await contentApi.search(searchQuery);
      // Filter based on selected content type
      if (contentType === 'movies') {
        return results.filter(item => item.Type === 'Movie');
      } else if (contentType === 'series') {
        return results.filter(item => item.Type === 'Series');
      }
      // For 'both', return movies and series
      return results.filter(item => item.Type === 'Movie' || item.Type === 'Series');
    },
    enabled: searchQuery.length > 2,
  });

  // Check movie duplicates when displayItems change
  useEffect(() => {
    const movies = displayItems.filter((item: any) => {
      const itemType = 'metadata' in item
        ? (JSON.parse(item.metadata || '{}').Type || 'Movie')
        : (item.Type || 'Movie');
      return itemType === 'Movie';
    });

    if (movies.length > 0) {
      checkMovieDuplicates(movies);
    }
  }, [displayItems]);

  const handleLibraryConfiguration = () => {
    if (!libraries) return;
    
    const selectedIds = libraries
      .filter((lib: MovieLibrary) => lib.is_selected)
      .map((lib: MovieLibrary) => lib.Id);
    
    configureLibrariesMutation.mutate(selectedIds);
  };

  const handleSyncMovies = () => {
    syncMoviesMutation.mutate();
  };

  const handleItemSelection = (itemId: string) => {
    const newSelection = new Set(selectedItems);
    if (newSelection.has(itemId)) {
      newSelection.delete(itemId);
    } else {
      newSelection.add(itemId);
    }
    setSelectedItems(newSelection);
  };

  const handleDownloadWithDrive = (drive: string) => {
    if (selectedItems.size === 0) return;
    
    const itemIds = Array.from(selectedItems);
    // For now, use the movies download endpoint for movies
    // TODO: Add series download support
    downloadMoviesMutation.mutate({ movies: itemIds, drive });
    setShowDriveSelection(false);
    setSelectedDrive('');
  };

  const handleSeriesExpansion = async (seriesId: string, seriesName: string) => {
    const newExpanded = new Set(expandedSeries);

    if (newExpanded.has(seriesId)) {
      // Collapse
      newExpanded.delete(seriesId);
      setExpandedSeries(newExpanded);
    } else {
      // Expand and load seasons if not already loaded
      newExpanded.add(seriesId);
      setExpandedSeries(newExpanded);

      if (!seriesSeasons.has(seriesId)) {
        try {
          // Load seasons from Emby 1
          const seasons = await contentApi.getSeriesDetails(seriesId);
          const newSeriesSeasons = new Map(seriesSeasons);
          newSeriesSeasons.set(seriesId, seasons);
          setSeriesSeasons(newSeriesSeasons);

          // Check which seasons exist on Emby 2
          try {
            const statusResponse = await contentApi.checkSeasonsStatus(seriesName, seasons);
            const newSeasonStatus = new Map(seasonStatus);
            newSeasonStatus.set(seriesId, statusResponse.seasonStatus);
            setSeasonStatus(newSeasonStatus);
          } catch (error) {
            console.error('Failed to check season status on Emby 2', error);
          }
        } catch (error) {
          console.error('Failed to load seasons for series', seriesId, error);
        }
      }
    }
  };

  // Check movie duplicates on Emby 2
  const checkMovieDuplicates = async (movies: any[]) => {
    if (movies.length === 0) return;

    try {
      const response = await contentApi.checkMovieDuplicates(movies);
      const statusMap = new Map<string, boolean>();

      response.movieStatus.forEach((status: any) => {
        statusMap.set(status.movieId, status.existsOnEmby2);
      });

      setMovieStatus(statusMap);
    } catch (error) {
      console.error('Failed to check movie duplicates:', error);
    }
  };

  const getMovieMetadata = (movie: LatestMovie) => {
    try {
      return JSON.parse(movie.metadata);
    } catch {
      return {};
    }
  };

  const renderItem = (item: LatestMovie | ContentSearchResult) => {
    // Get metadata - different structure for cached vs search results
    const metadata = 'metadata' in item ? getMovieMetadata(item as LatestMovie) : item as ContentSearchResult;
    const itemId = 'emby1_item_id' in item ? item.emby1_item_id : item.Id;
    const itemName = 'name' in item ? item.name : item.Name;
    const itemType = metadata.Type || ('Type' in item ? item.Type : 'Movie');
    const isSelected = selectedItems.has(itemId);
    const isOnEmby2 = itemType === 'Movie'
      ? (movieStatus.get(itemId) || ('is_on_emby2' in item ? item.is_on_emby2 : false))
      : ('is_on_emby2' in item ? item.is_on_emby2 : false);
    const isExpanded = expandedSeries.has(itemId);
    const seasons = seriesSeasons.get(itemId) || [];

    return (
      <div key={itemId}>
        {/* Main Item Card */}
        <div
          className={`card ${isOnEmby2 ? 'opacity-75 bg-gray-50 border-green-200' : ''} ${isSelected ? 'ring-2 ring-primary-500' : ''}`}
        >
          <div className="flex items-start gap-4">
            {/* Selection/Expansion Control */}
            <div className="flex-shrink-0 mt-1">
              {itemType === 'Series' ? (
                <button
                  onClick={() => handleSeriesExpansion(itemId, itemName)}
                  disabled={isOnEmby2}
                  className="w-5 h-5 flex items-center justify-center text-primary-600 hover:text-primary-700 disabled:opacity-50"
                >
                  {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </button>
              ) : (
                <input
                  type="checkbox"
                  checked={isSelected}
                  disabled={isOnEmby2}
                  onChange={() => handleItemSelection(itemId)}
                  className="w-5 h-5 text-primary-600 rounded focus:ring-primary-500 disabled:opacity-50"
                />
              )}
            </div>

            {/* Item Image */}
            <div className="flex-shrink-0 w-24 h-36 bg-gray-200 rounded-lg overflow-hidden relative shadow-md">
              <img
                src={`/api/movies/image/${itemId}/Primary?width=200&height=300&quality=85`}
                alt={`${itemName} poster`}
                className="w-full h-full object-cover transition-opacity duration-200"
                onError={(e) => {
                  const img = e.target as HTMLImageElement;
                  img.style.display = 'none';
                  const fallback = img.parentElement?.querySelector('.fallback-icon') as HTMLElement;
                  if (fallback) {
                    fallback.style.display = 'flex';
                  }
                  const loader = img.parentElement?.querySelector('.loading-icon') as HTMLElement;
                  if (loader) {
                    loader.style.display = 'none';
                  }
                }}
                onLoad={(e) => {
                  const img = e.target as HTMLImageElement;
                  const loader = img.parentElement?.querySelector('.loading-icon') as HTMLElement;
                  if (loader) {
                    loader.style.display = 'none';
                  }
                  const fallback = img.parentElement?.querySelector('.fallback-icon') as HTMLElement;
                  if (fallback) {
                    fallback.style.display = 'none';
                  }
                }}
              />
              <div className="loading-icon absolute inset-0 flex items-center justify-center bg-gray-100">
                <Loader2 className="h-6 w-6 text-gray-400 animate-spin" />
              </div>
              <div className="fallback-icon absolute inset-0 items-center justify-center bg-gray-200" style={{ display: 'none' }}>
                {itemType === 'Series' ? <Tv className="h-8 w-8 text-gray-400" /> : <Film className="h-8 w-8 text-gray-400" />}
              </div>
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
                    {isOnEmby2 && (
                      <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-green-100 text-green-800">
                        <CheckCircle className="h-3 w-3 mr-1" />
                        On Emby 2
                      </span>
                    )}
                  </div>
                  
                  <div className="flex flex-wrap items-center gap-4 mt-2 text-sm text-gray-600">
                    {(metadata.ProductionYear || metadata.Year) && (
                      <span className="flex items-center gap-1">
                        <Calendar className="h-4 w-4" />
                        {metadata.ProductionYear || metadata.Year}
                      </span>
                    )}
                    
                    {metadata.CommunityRating && (
                      <span className="flex items-center gap-1">
                        <Star className="h-4 w-4 text-yellow-500" />
                        {metadata.CommunityRating.toFixed(1)}
                      </span>
                    )}
                    
                    {'library_name' in item && item.library_name && (
                      <span className="px-2 py-1 bg-gray-100 rounded-md text-xs">
                        {item.library_name}
                      </span>
                    )}
                    
                    {'date_added' in item && (
                      <span className="text-xs text-gray-500">
                        Added {new Date(item.date_added).toLocaleDateString()}
                      </span>
                    )}
                  </div>

                  {metadata.Overview && (
                    <p className="mt-2 text-sm text-gray-600 line-clamp-2">
                      {metadata.Overview}
                    </p>
                  )}

                  {metadata.Genres && metadata.Genres.length > 0 && (
                    <div className="flex flex-wrap gap-2 mt-2">
                      {metadata.Genres.slice(0, 5).map((genre: string) => (
                        <span
                          key={genre}
                          className="inline-flex items-center px-2 py-1 rounded-md bg-gray-100 text-xs text-gray-700"
                        >
                          {genre}
                        </span>
                      ))}
                      {metadata.Genres.length > 5 && (
                        <span className="inline-flex items-center px-2 py-1 rounded-md bg-gray-100 text-xs text-gray-700">
                          +{metadata.Genres.length - 5} more
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Status Indicator */}
                <div className="flex-shrink-0 ml-4">
                  {isOnEmby2 ? (
                    <div className="flex items-center gap-2 text-gray-500">
                      <CheckCircle className="h-5 w-5" />
                      <span className="text-sm">On Emby 2</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-green-600">
                      <XCircle className="h-5 w-5" />
                      <span className="text-sm">Available</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Seasons Display (for expanded series) */}
        {itemType === 'Series' && isExpanded && (
          <div className="ml-8 mt-4 space-y-2">
            {seasons.length > 0 ? (
              seasons.map((season: any) => {
                const seasonId = season.Id;
                const seasonName = season.Name;
                const isSeasonSelected = selectedItems.has(seasonId);
                const seasonStatusData = seasonStatus.get(itemId);
                const currentSeasonStatus = seasonStatusData?.find(s => s.seasonId === seasonId);
                const existsOnEmby2 = currentSeasonStatus?.existsOnEmby2 || false;

                // Try multiple possible episode count fields
                const episodeCount = season.ChildCount || season.RecursiveItemCount || 0;

                return (
                  <div
                    key={seasonId}
                    className={`card ${existsOnEmby2 ? 'bg-gray-100 opacity-75' : 'bg-gray-50'} border-l-4 ${existsOnEmby2 ? 'border-l-green-500' : 'border-l-purple-500'} ${isSeasonSelected ? 'ring-2 ring-primary-500' : ''}`}
                  >
                    <div className="flex items-center gap-4 py-2">
                      <input
                        type="checkbox"
                        checked={isSeasonSelected}
                        disabled={existsOnEmby2}
                        onChange={() => handleItemSelection(seasonId)}
                        className="w-4 h-4 text-primary-600 rounded focus:ring-primary-500 disabled:opacity-50"
                      />
                      <div className="flex-1">
                        <div className="flex items-center gap-2">
                          <h4 className="font-medium text-gray-900">{seasonName}</h4>
                          {existsOnEmby2 && (
                            <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-green-100 text-green-800">
                              <CheckCircle className="h-3 w-3 mr-1" />
                              On Emby 2
                            </span>
                          )}
                        </div>
                        <p className="text-sm text-gray-600">
                          {episodeCount} episodes
                        </p>
                      </div>
                      <span className="text-xs text-gray-500">
                        {season.ProductionYear}
                      </span>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="text-center py-4 text-gray-500">
                <Loader2 className="h-4 w-4 animate-spin mx-auto mb-2" />
                Loading seasons...
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const displayItems = searchQuery.length > 2 
    ? searchResults || [] 
    : (contentType === 'movies' ? latestMovies || [] : []);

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
            onClick={handleSyncMovies}
            disabled={syncMoviesMutation.isPending}
            className="btn btn-primary flex items-center gap-2"
          >
            {syncMoviesMutation.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            Sync Emby
          </button>
        </div>
      </div>

      {/* Content Search & Management */}
      <div className="card">
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
          {contentType === 'movies' ? <Film className="h-5 w-5" /> : 
           contentType === 'series' ? <Tv className="h-5 w-5" /> :
           <><Film className="h-4 w-4" /><Tv className="h-4 w-4" /></>}
          Content Search & Management
        </h2>
        
        {/* Content Type Selector */}
        <div className="flex items-center gap-4 mb-4">
          <label className="text-sm font-medium text-gray-700">Content Type:</label>
          <div className="flex gap-2">
            <button
              onClick={() => setContentType('movies')}
              className={`px-3 py-1 rounded-md text-sm font-medium transition-colors ${
                contentType === 'movies' 
                  ? 'bg-primary-100 text-primary-800 border border-primary-300' 
                  : 'bg-gray-100 text-gray-600 border border-gray-300 hover:bg-gray-200'
              }`}
            >
              <Film className="h-4 w-4 inline mr-1" />
              Movies
            </button>
            <button
              onClick={() => setContentType('series')}
              className={`px-3 py-1 rounded-md text-sm font-medium transition-colors ${
                contentType === 'series' 
                  ? 'bg-primary-100 text-primary-800 border border-primary-300' 
                  : 'bg-gray-100 text-gray-600 border border-gray-300 hover:bg-gray-200'
              }`}
            >
              <Tv className="h-4 w-4 inline mr-1" />
              Series
            </button>
            <button
              onClick={() => setContentType('both')}
              className={`px-3 py-1 rounded-md text-sm font-medium transition-colors ${
                contentType === 'both' 
                  ? 'bg-primary-100 text-primary-800 border border-primary-300' 
                  : 'bg-gray-100 text-gray-600 border border-gray-300 hover:bg-gray-200'
              }`}
            >
              Both
            </button>
          </div>
        </div>
        
        <div className="flex flex-col sm:flex-row gap-4 mb-4">
          <div className="relative flex-1">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <Search className="h-5 w-5 text-gray-400" />
            </div>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.currentTarget.value)}
              className="input pl-10"
              placeholder={`Search ${contentType === 'both' ? 'movies and series' : contentType}...`}
            />
          </div>
          
          <button
            onClick={() => setShowDriveSelection(true)}
            disabled={selectedItems.size === 0}
            className="btn btn-success flex items-center gap-2"
          >
            <Download className="h-4 w-4" />
            Download Selected ({selectedItems.size})
          </button>
        </div>

        {/* Selection Summary */}
        {selectedItems.size > 0 && (
          <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 mb-4">
            <p className="text-sm text-blue-800">
              {selectedItems.size} item(s) selected for download
            </p>
          </div>
        )}
      </div>

      {/* Latest Movies Display */}
      {searchLoading || moviesLoading ? (
        <div className="card">
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-8 w-8 animate-spin text-primary-600" />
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
            <Film className="h-12 w-12 text-gray-400 mx-auto mb-4" />
            <p className="text-gray-600 mb-2">
              {searchQuery.length > 2 
                ? `No ${contentType} found matching your search.` 
                : `No ${contentType === 'movies' ? 'movies' : 'content'} available. ${contentType === 'movies' ? 'Configure libraries and sync to get started.' : 'Use search to find series.'}`}
            </p>
            {!searchQuery && contentType === 'movies' && (
              <button
                onClick={() => setShowLibrarySettings(true)}
                className="text-primary-600 hover:text-primary-700 underline"
              >
                Configure Movie Libraries
              </button>
            )}
          </div>
        </div>
      )}

      {/* Library Settings Modal */}
      {showLibrarySettings && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg p-6 w-full max-w-md">
            <h2 className="text-lg font-semibold mb-4">Configure Movie Libraries</h2>
            
            {librariesLoading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
            ) : libraries && libraries.length > 0 ? (
              <div className="space-y-3 mb-6">
                {libraries.map((library: MovieLibrary) => (
                  <label key={library.Id} className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      checked={library.is_selected}
                      onChange={(e) => {
                        // Update local state for immediate UI feedback
                        const updatedLibraries = libraries.map((lib: MovieLibrary) =>
                          lib.Id === library.Id 
                            ? { ...lib, is_selected: e.target.checked }
                            : lib
                        );
                        queryClient.setQueryData(['movieLibraries'], updatedLibraries);
                      }}
                      className="w-4 h-4 text-primary-600 rounded focus:ring-primary-500"
                    />
                    <div className="flex-1">
                      <div className="font-medium">{library.Name}</div>
                      <div className="text-sm text-gray-500">{library.CollectionType}</div>
                    </div>
                  </label>
                ))}
              </div>
            ) : (
              <div className="text-center py-6 text-gray-500">
                <AlertTriangle className="h-8 w-8 mx-auto mb-2" />
                <p>No movie libraries found on Emby 1</p>
              </div>
            )}

            <div className="flex items-center justify-end gap-3">
              <button
                onClick={() => setShowLibrarySettings(false)}
                className="btn btn-secondary"
              >
                Cancel
              </button>
              <button
                onClick={handleLibraryConfiguration}
                disabled={configureLibrariesMutation.isPending || !libraries}
                className="btn btn-primary flex items-center gap-2"
              >
                {configureLibrariesMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Check className="h-4 w-4" />
                )}
                Save Configuration
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Drive Selection Modal */}
      {showDriveSelection && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg p-6 w-full max-w-4xl max-h-[80vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-xl font-semibold text-gray-900">Select Download Drive</h2>
              <button
                onClick={() => setShowDriveSelection(false)}
                className="text-gray-400 hover:text-gray-600"
              >
                <XCircle className="h-6 w-6" />
              </button>
            </div>
            
            <div className="mb-4">
              <p className="text-sm text-gray-600">
                Downloading {selectedItems.size} item(s). Choose your target drive:
              </p>
            </div>

            {drives && drives.length > 0 ? (
              <div className="grid gap-4 md:grid-cols-2">
                {drives.map((drive: any) => {
                  const freeSpaceGB = Math.round(drive.freeSpace / (1024 ** 3));
                  const totalSpaceGB = Math.round(drive.totalSpace / (1024 ** 3));
                  const freeSpaceTB = (drive.freeSpace / (1024 ** 4)).toFixed(1);
                  const totalSpaceTB = (drive.totalSpace / (1024 ** 4)).toFixed(1);
                  
                  return (
                    <div
                      key={drive.name}
                      className={`border rounded-lg p-4 cursor-pointer transition-all hover:border-primary-500 hover:shadow-md ${
                        selectedDrive === drive.name ? 'border-primary-500 bg-primary-50' : 'border-gray-200'
                      }`}
                      onClick={() => setSelectedDrive(drive.name)}
                    >
                      <div className="flex items-start justify-between mb-3">
                        <div className="flex-1">
                          <h3 className="font-semibold text-gray-900 mb-1">{drive.name}</h3>
                          <p className="text-sm text-gray-600 mb-2">{drive.path}</p>
                          
                          <div className="flex items-center gap-2 mb-2">
                            <span className={`inline-flex items-center px-2 py-1 rounded-full text-xs font-medium ${
                              drive.type === 'network' ? 'bg-blue-100 text-blue-800' : 'bg-green-100 text-green-800'
                            }`}>
                              {drive.type === 'network' ? 'Network Drive' : 'Google Drive'}
                            </span>
                            
                            {drive.isMounted && (
                              <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-green-100 text-green-800">
                                <CheckCircle className="h-3 w-3 mr-1" />
                                Mounted
                              </span>
                            )}
                            
                            {drive.isWritable && (
                              <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-blue-100 text-blue-800">
                                Writable
                              </span>
                            )}
                          </div>
                        </div>
                        
                        <div className="flex-shrink-0 ml-4">
                          <input
                            type="radio"
                            name="selectedDrive"
                            checked={selectedDrive === drive.name}
                            onChange={() => setSelectedDrive(drive.name)}
                            className="w-4 h-4 text-primary-600 focus:ring-primary-500"
                          />
                        </div>
                      </div>
                      
                      {/* Storage Information */}
                      <div className="space-y-2">
                        <div className="flex justify-between text-sm">
                          <span className="text-gray-600">Available Space:</span>
                          <span className="font-medium text-green-600">
                            {freeSpaceGB > 1024 ? `${freeSpaceTB} TB` : `${freeSpaceGB} GB`}
                          </span>
                        </div>
                        
                        <div className="flex justify-between text-sm">
                          <span className="text-gray-600">Total Space:</span>
                          <span className="text-gray-900">
                            {totalSpaceGB > 1024 ? `${totalSpaceTB} TB` : `${totalSpaceGB} GB`}
                          </span>
                        </div>
                        
                        <div className="w-full bg-gray-200 rounded-full h-2">
                          <div
                            className={`h-2 rounded-full ${
                              drive.percentUsed > 90 ? 'bg-red-500' : 
                              drive.percentUsed > 70 ? 'bg-yellow-500' : 'bg-green-500'
                            }`}
                            style={{ width: `${drive.percentUsed}%` }}
                          ></div>
                        </div>
                        
                        <div className="flex justify-between text-xs text-gray-500">
                          <span>{drive.percentUsed}% used</span>
                          <span>
                            {drive.percentUsed > 90 ? 'Almost Full' : 
                             drive.percentUsed > 70 ? 'Getting Full' : 'Good Space'}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-center py-8">
                <AlertTriangle className="h-12 w-12 text-gray-400 mx-auto mb-4" />
                <p className="text-gray-600">No drives available for download</p>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 mt-6 pt-4 border-t">
              <button
                onClick={() => setShowDriveSelection(false)}
                className="btn btn-secondary"
              >
                Cancel
              </button>
              <button
                onClick={() => handleDownloadWithDrive(selectedDrive)}
                disabled={!selectedDrive || downloadMoviesMutation.isPending}
                className="btn btn-primary flex items-center gap-2"
              >
                {downloadMoviesMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                Download to Selected Drive
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Success/Error Messages */}
      {syncMoviesMutation.isSuccess && (
        <div className="fixed bottom-4 right-4 bg-green-500 text-white p-3 rounded-lg shadow-lg">
          Movies synced successfully!
        </div>
      )}
      
      {downloadMoviesMutation.isSuccess && (
        <div className="fixed bottom-4 right-4 bg-blue-500 text-white p-3 rounded-lg shadow-lg">
          Movies queued for download!
        </div>
      )}
    </div>
  );
};

export default EnhancedContentPage;
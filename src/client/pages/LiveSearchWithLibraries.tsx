import React, { useState, useCallback, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { 
  Search, 
  Film, 
  Tv, 
  Loader2,
  Check,
  Plus,
  ChevronRight,
  ChevronDown,
  PlayCircle,
  AlertCircle
} from 'lucide-react';
import {
  embyApi,
  contentApi,
  ContentSearchResult,
  EmbySeasonSummary,
  SyncedContent,
  SyncConflict
} from '../lib/api';
import debounce from 'lodash/debounce';
import DriveSelector from '../components/DriveSelector';

type SearchResult = ContentSearchResult;

interface SeriesWithSeasons {
  series: SearchResult;
  seasons: EmbySeasonSummary[];
  expanded: boolean;
  checkingConflicts?: boolean;
  seasonsOnEmby2?: number[];
}

const LiveSearchWithLibraries: React.FC = () => {
  const queryClient = useQueryClient();
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [seriesWithSeasons, setSeriesWithSeasons] = useState<Map<string, SeriesWithSeasons>>(new Map());
  const [isSearching, setIsSearching] = useState(false);
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
  const [syncedItems, setSyncedItems] = useState<Set<string>>(new Set());
  const [isSyncing, setIsSyncing] = useState(false);
  const [showDriveModal, setShowDriveModal] = useState(false);
  const [currentSeriesName, setCurrentSeriesName] = useState<string>('');

  // Load already synced items on mount
  useEffect(() => {
    loadSyncedItems();
  }, []);

  const loadSyncedItems = async () => {
    try {
      const response = await contentApi.getSyncedItems();
      setSyncedItems(new Set(response.map((item: SyncedContent) => item.emby1_item_id)));
    } catch (error) {
      console.error('Failed to load synced items:', error);
    }
  };


  // Debounced search function
  const performSearch = useCallback(
    debounce(async (query: string) => {
      if (query.length < 2) {
        setSearchResults([]);
        setSeriesWithSeasons(new Map());
        return;
      }

      setIsSearching(true);
      try {
        const results = await embyApi.searchContent(query);
        
        // Group series and their seasons
        const seriesMap = new Map<string, SeriesWithSeasons>();
        const movies: SearchResult[] = [];
        const standaloneItems: SearchResult[] = [];

        results.forEach((item) => {
          if (item.Type === 'Series') {
            seriesMap.set(item.Id, {
              series: item,
              seasons: [],
              expanded: false
            });
          } else if (item.Type === 'Movie') {
            movies.push(item);
          } else if (item.Type === 'Season' && item.SeriesName) {
            // We'll fetch seasons when series is expanded
          } else {
            standaloneItems.push(item);
          }
        });

        setSeriesWithSeasons(seriesMap);
        setSearchResults([...movies, ...standaloneItems]);
      } catch (error) {
        console.error('Search failed:', error);
      } finally {
        setIsSearching(false);
      }
    }, 500),
    []
  );

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setSearchQuery(value);
    performSearch(value);
  };

  const checkSeriesConflicts = async (seriesName: string): Promise<number[]> => {
    try {
      const response = await fetch(`/api/emby/check-series/${encodeURIComponent(seriesName)}`, {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      const data = await response.json() as { exists?: boolean; seasons?: number[] };
      return data.exists && Array.isArray(data.seasons) ? data.seasons : [];
    } catch (error) {
      console.error('Failed to check series conflicts:', error);
      return [];
    }
  };

  const toggleSeriesExpansion = async (seriesId: string) => {
    const seriesData = seriesWithSeasons.get(seriesId);
    if (!seriesData) return;

    if (!seriesData.expanded) {
      // Mark as checking conflicts
      seriesData.checkingConflicts = true;
      setSeriesWithSeasons(new Map(seriesWithSeasons));

      // Check for conflicts on Emby 2
      const conflictingSeasons = await checkSeriesConflicts(seriesData.series.Name);
      seriesData.seasonsOnEmby2 = conflictingSeasons;
      
      // Fetch seasons if not already loaded
      if (seriesData.seasons.length === 0) {
        try {
          const seasons = await embyApi.getSeriesSeasons(seriesId);
          seriesData.seasons = seasons;
        } catch (error) {
          console.error('Failed to fetch seasons:', error);
        }
      }
      
      seriesData.checkingConflicts = false;
    }

    seriesData.expanded = !seriesData.expanded;
    setSeriesWithSeasons(new Map(seriesWithSeasons));
  };

  const toggleItemSelection = (itemId: string) => {
    const newSelected = new Set(selectedItems);
    if (newSelected.has(itemId)) {
      newSelected.delete(itemId);
    } else {
      newSelected.add(itemId);
    }
    setSelectedItems(newSelected);
  };

  const selectAllSeasons = (seriesId: string) => {
    const seriesData = seriesWithSeasons.get(seriesId);
    if (!seriesData) return;

    const newSelected = new Set(selectedItems);
    // Only add seasons that don't exist on Emby 2
    seriesData.seasons.forEach(season => {
      const isOnEmby2 = seriesData.seasonsOnEmby2?.includes(season.IndexNumber || -1);
      if (!isOnEmby2 && !syncedItems.has(season.Id)) {
        newSelected.add(season.Id);
      }
    });
    setSelectedItems(newSelected);
  };

  const proceedWithSync = async (drivePath: string) => {
    if (selectedItems.size === 0) return;
    
    setShowDriveModal(false);
    setSelectedDrive(drivePath);
    setIsSyncing(true);

    try {
      // First, check for conflicts
      const itemIds = Array.from(selectedItems);
      const conflictResponse = await contentApi.checkConflicts(itemIds);
      
      if (conflictResponse.conflicts && conflictResponse.conflicts.length > 0) {
        // Show conflicts to user
        const conflictMessage = conflictResponse.conflicts
          .map((conflict: SyncConflict) => `${conflict.item.Name} - Already exists on Emby 2`)
          .join('\n');
        
        const proceed = window.confirm(
          `The following items already exist on Emby Server 2:\n\n${conflictMessage}\n\n` +
          `Only new content will be proxied from Emby Server 1. Continue?`
        );
        
        if (!proceed) {
          setIsSyncing(false);
          return;
        }
      }
      
      // Execute the sync plan with selected drive
      await contentApi.executeSyncPlan(conflictResponse, drivePath);

      // Update synced items
      setSyncedItems(new Set([...syncedItems, ...conflictResponse.itemsToProxy.map((item) => item.Id)]));
      setSelectedItems(new Set());
      
      alert(
        `Download queued successfully!\n` +
        `${conflictResponse.itemsToProxy.length} items will be downloaded\n` +
        `${conflictResponse.itemsToSkip.length} items already exist on Emby 2\n` +
        `Target Drive: ${drivePath}`
      );
      
      queryClient.invalidateQueries({ queryKey: ['syncStatus'] });
    } catch (error) {
      console.error('Failed to sync items:', error);
      alert('Failed to sync selected items');
    } finally {
      setIsSyncing(false);
    }
  };

  const syncSelectedItems = () => {
    if (selectedItems.size === 0) return;
    
    // Determine series name if applicable
    let seriesName = '';
    
    // Check if it's a series from seriesWithSeasons
    seriesWithSeasons.forEach((value, key) => {
      if (selectedItems.has(key) || value.seasons.some(s => selectedItems.has(s.Id))) {
        seriesName = value.series.Name;
      }
    });
    
    setCurrentSeriesName(seriesName);
    setShowDriveModal(true);
  };

  const removeFromSync = async (itemId: string) => {
    try {
      await contentApi.removeFromSync(itemId);
      syncedItems.delete(itemId);
      setSyncedItems(new Set(syncedItems));
      queryClient.invalidateQueries({ queryKey: ['syncStatus'] });
    } catch (error) {
      console.error('Failed to remove from sync:', error);
    }
  };


  return (
    <div className="p-6 max-w-7xl mx-auto">
      <div className="mb-8">
        <h1 className="text-3xl font-bold mb-2">Search & Sync Content</h1>
        <p className="text-gray-600">Search for content on Emby Server 1 and select what to sync with Emby Server 2</p>
      </div>

      {/* Search Bar */}
      <div className="relative mb-6">
        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-5 w-5 text-gray-400" />
        <input
          type="text"
          value={searchQuery}
          onChange={handleSearchChange}
          placeholder="Search for movies, series, or episodes..."
          className="w-full pl-10 pr-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none text-gray-900 bg-white placeholder-gray-500"
          style={{ color: '#111827', backgroundColor: '#ffffff' }}
        />
        {isSearching && (
          <Loader2 className="absolute right-3 top-1/2 transform -translate-y-1/2 h-5 w-5 text-blue-500 animate-spin" />
        )}
      </div>

      {/* Selected Items Bar */}
      {selectedItems.size > 0 && (
        <div className="mb-6 p-4 bg-blue-50 rounded-lg flex items-center justify-between">
          <span className="text-blue-700">
            {selectedItems.size} item{selectedItems.size !== 1 ? 's' : ''} selected
          </span>
          <div className="flex gap-2">
            <button
              onClick={() => setSelectedItems(new Set())}
              className="px-4 py-2 text-gray-600 hover:text-gray-800"
            >
              Clear Selection
            </button>
            <button
              onClick={syncSelectedItems}
              disabled={isSyncing}
              className="px-4 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600 disabled:opacity-50 flex items-center gap-2"
            >
              {isSyncing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Syncing...
                </>
              ) : (
                <>
                  <Plus className="h-4 w-4" />
                  Add to Sync
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Search Results */}
      <div className="space-y-2">
        {/* Series Results */}
        {Array.from(seriesWithSeasons.values()).map(({ series, seasons, expanded, checkingConflicts, seasonsOnEmby2 }) => (
          <div key={series.Id} className="border rounded-lg bg-white shadow-sm">
            <div className="p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3 flex-1">
                  <button
                    onClick={() => toggleSeriesExpansion(series.Id)}
                    className="p-1 hover:bg-gray-100 rounded"
                  >
                    {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  </button>
                  <Tv className="h-5 w-5 text-blue-500" />
                  <div className="flex-1">
                    <h3 className="font-semibold">{series.Name}</h3>
                    {series.Year && <p className="text-sm text-gray-600">Year: {series.Year}</p>}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {syncedItems.has(series.Id) ? (
                    <button
                      onClick={() => removeFromSync(series.Id)}
                      className="px-3 py-1 bg-green-100 text-green-700 rounded-lg text-sm flex items-center gap-1"
                    >
                      <Check className="h-4 w-4" />
                      Synced
                    </button>
                  ) : (
                    <>
                      {expanded && seasonsOnEmby2 && (
                        <button
                          onClick={() => selectAllSeasons(series.Id)}
                          disabled={seasons.every(s => seasonsOnEmby2.includes(s.IndexNumber || -1))}
                          className={`px-3 py-1 rounded-lg text-sm ${
                            seasons.every(s => seasonsOnEmby2.includes(s.IndexNumber || -1))
                              ? 'bg-gray-100 text-gray-400 cursor-not-allowed'
                              : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                          }`}
                        >
                          Select Available
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
            
            {expanded && (
              <div className="border-t px-4 py-2 bg-gray-50">
                {checkingConflicts ? (
                  <div className="flex items-center justify-center py-4">
                    <Loader2 className="h-5 w-5 animate-spin text-blue-500 mr-2" />
                    <span className="text-sm text-gray-600">Checking for existing content on Emby 2...</span>
                  </div>
                ) : seasons.length > 0 ? (
                  <div className="ml-8 space-y-2">
                    {seasonsOnEmby2 && seasonsOnEmby2.length > 0 && (
                      <div className="text-xs text-orange-600 mb-2 flex items-center gap-2">
                        <AlertCircle className="h-4 w-4" />
                        Some seasons already exist on Emby 2 and are disabled
                      </div>
                    )}
                    {seasons.map((season) => {
                      const isOnEmby2 = seasonsOnEmby2?.includes(season.IndexNumber || -1);
                      const isDisabled = isOnEmby2 || syncedItems.has(season.Id);
                      
                      return (
                        <div 
                          key={season.Id} 
                          className={`flex items-center justify-between p-2 rounded ${
                            isDisabled ? 'bg-gray-100 opacity-60' : 'hover:bg-gray-100'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <PlayCircle className={`h-4 w-4 ${isDisabled ? 'text-gray-400' : 'text-gray-500'}`} />
                            <span className={`text-sm ${isDisabled ? 'text-gray-500' : ''}`}>
                              {season.Name}
                            </span>
                            {isOnEmby2 && (
                              <span className="text-xs bg-orange-100 text-orange-700 px-2 py-0.5 rounded">
                                Already on Emby 2
                              </span>
                            )}
                          </div>
                          {syncedItems.has(season.Id) ? (
                            <span className="text-xs text-green-600">✓ Downloaded</span>
                          ) : isOnEmby2 ? (
                            <div className="text-xs text-gray-500">Not available</div>
                          ) : (
                            <input
                              type="checkbox"
                              checked={selectedItems.has(season.Id)}
                              onChange={() => toggleItemSelection(season.Id)}
                              disabled={isDisabled}
                              className={`h-4 w-4 ${isDisabled ? 'text-gray-300 cursor-not-allowed' : 'text-blue-500'}`}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-center py-4 text-sm text-gray-500">
                    No seasons found
                  </div>
                )}
              </div>
            )}
          </div>
        ))}

        {/* Movie Results */}
        {searchResults.filter(item => item.Type === 'Movie').map((movie) => (
          <div key={movie.Id} className="flex items-center justify-between p-4 border rounded-lg bg-white shadow-sm hover:shadow-md transition-shadow">
            <div className="flex items-center gap-3 flex-1">
              <Film className="h-5 w-5 text-purple-500" />
              <div className="flex-1">
                <h3 className="font-semibold">{movie.Name}</h3>
                <div className="flex items-center gap-4 text-sm text-gray-600">
                  {movie.Year && <span>Year: {movie.Year}</span>}
                  {movie.PremiereDate && <span>{new Date(movie.PremiereDate).toLocaleDateString()}</span>}
                </div>
              </div>
            </div>
            {syncedItems.has(movie.Id) ? (
              <button
                onClick={() => removeFromSync(movie.Id)}
                className="px-3 py-1 bg-green-100 text-green-700 rounded-lg text-sm flex items-center gap-1"
              >
                <Check className="h-4 w-4" />
                Synced
              </button>
            ) : (
              <input
                type="checkbox"
                checked={selectedItems.has(movie.Id)}
                onChange={() => toggleItemSelection(movie.Id)}
                className="h-5 w-5 text-blue-500"
              />
            )}
          </div>
        ))}
      </div>

      {/* Drive Selection Modal */}
      <DriveSelector
        isOpen={showDriveModal}
        onClose={() => setShowDriveModal(false)}
        onSelect={proceedWithSync}
        seriesName={currentSeriesName}
      />

      {/* No Results */}
      {!isSearching && searchQuery.length >= 2 && searchResults.length === 0 && seriesWithSeasons.size === 0 && (
        <div className="text-center py-12 text-gray-500">
          No results found for "{searchQuery}"
        </div>
      )}

      {/* Initial State */}
      {searchQuery.length < 2 && (
        <div className="text-center py-12 text-gray-500">
          Start typing to search for content on Emby Server 1
        </div>
      )}
    </div>
  );
};

export default LiveSearchWithLibraries;

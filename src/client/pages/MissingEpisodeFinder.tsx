import React, { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import {
  Search,
  AlertTriangle,
  Download,
  CheckCircle,
  XCircle,
  Info,
  Loader2,
  ChevronDown,
  ChevronRight,
  FileSearch
} from 'lucide-react';

interface Series {
  Id: string;
  Name: string;
  ProductionYear?: number;
  PremiereDate?: string;
}

interface Episode {
  Id: string;
  Name: string;
  SeriesId: string;
  SeriesName: string;
  SeasonNumber: number;
  IndexNumber: number;
  PremiereDate?: string;
  Overview?: string;
}

interface SeasonComparison {
  seasonNumber: number;
  emby1Episodes: Episode[];
  emby2Episodes: Episode[];
  missingEpisodes: Episode[];
  extraEpisodes: Episode[];
  matchedEpisodes: { emby1: Episode; emby2: Episode }[];
}

interface ComparisonResult {
  seriesName: string;
  emby1SeriesId: string;
  emby2SeriesId: string;
  totalEmby1Episodes: number;
  totalEmby2Episodes: number;
  totalMissingEpisodes: number;
  seasons: SeasonComparison[];
}

const MissingEpisodeFinder: React.FC = () => {
  const [selectedSeries, setSelectedSeries] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedSeasons, setExpandedSeasons] = useState<Set<number>>(new Set());
  const [selectedMissing, setSelectedMissing] = useState<Set<string>>(new Set());
  const [isDownloading, setIsDownloading] = useState(false);

  // Fetch recently synced series
  const { data: recentSeries } = useQuery<Series[]>({
    queryKey: ['recent-series'],
    queryFn: async () => {
      const response = await fetch('/api/missing/recent-series', {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      if (!response.ok) throw new Error('Failed to fetch recent series');
      return response.json();
    }
  });

  // Search for series
  const { data: searchResults, isLoading: searching, refetch: searchSeries } = useQuery<Series[]>({
    queryKey: ['search-series', searchQuery],
    queryFn: async () => {
      if (!searchQuery) return [];
      const response = await fetch(`/api/missing/search-series?q=${encodeURIComponent(searchQuery)}`, {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      if (!response.ok) throw new Error('Failed to search series');
      return response.json();
    },
    enabled: false
  });

  // Compare episodes between servers
  const { data: comparison, isLoading: comparing, refetch: compareEpisodes } = useQuery<ComparisonResult>({
    queryKey: ['episode-comparison', selectedSeries],
    queryFn: async () => {
      const response = await fetch(`/api/missing/compare/${encodeURIComponent(selectedSeries)}`, {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      if (!response.ok) throw new Error('Failed to compare episodes');
      return response.json();
    },
    enabled: false
  });

  // Download missing episodes
  const downloadMissing = useMutation({
    mutationFn: async (episodes: Episode[]) => {
      const response = await fetch('/api/missing/download', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify({ episodes })
      });
      if (!response.ok) throw new Error('Failed to queue downloads');
      return response.json();
    },
    onSuccess: () => {
      setSelectedMissing(new Set());
      setIsDownloading(false);
      alert('Missing episodes queued for download!');
    },
    onError: (error) => {
      setIsDownloading(false);
      alert(`Failed to queue downloads: ${error.message}`);
    }
  });

  const handleSeriesSelect = (seriesName: string) => {
    setSelectedSeries(seriesName);
    compareEpisodes();
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery) {
      searchSeries();
    }
  };

  const toggleSeason = (seasonNumber: number) => {
    const newExpanded = new Set(expandedSeasons);
    if (newExpanded.has(seasonNumber)) {
      newExpanded.delete(seasonNumber);
    } else {
      newExpanded.add(seasonNumber);
    }
    setExpandedSeasons(newExpanded);
  };

  const toggleEpisodeSelection = (episodeId: string) => {
    const newSelected = new Set(selectedMissing);
    if (newSelected.has(episodeId)) {
      newSelected.delete(episodeId);
    } else {
      newSelected.add(episodeId);
    }
    setSelectedMissing(newSelected);
  };

  const selectAllMissing = () => {
    if (comparison) {
      const allMissing = new Set<string>();
      comparison.seasons.forEach(season => {
        season.missingEpisodes.forEach(ep => {
          allMissing.add(ep.Id);
        });
      });
      setSelectedMissing(allMissing);
    }
  };

  const downloadSelected = () => {
    if (comparison && selectedMissing.size > 0) {
      const episodesToDownload = comparison.seasons.flatMap(season =>
        season.missingEpisodes.filter(ep => selectedMissing.has(ep.Id))
      );
      setIsDownloading(true);
      downloadMissing.mutate(episodesToDownload);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 py-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900 flex items-center gap-3">
            <FileSearch className="h-8 w-8 text-blue-600" />
            Missing Episode Finder
          </h1>
          <p className="mt-2 text-gray-600">
            Compare episodes between Emby servers and download missing content
          </p>
        </div>

        {/* Series Selection */}
        <div className="bg-white rounded-lg shadow-sm p-6 mb-6">
          <h2 className="text-lg font-semibold mb-4">Select a Series</h2>
          
          {/* Search Bar */}
          <form onSubmit={handleSearch} className="mb-4">
            <div className="flex gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search for a series..."
                className="flex-1 px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="submit"
                disabled={!searchQuery || searching}
                className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
              >
                {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                Search
              </button>
            </div>
          </form>

          {/* Recent Series */}
          {!searchQuery && recentSeries && recentSeries.length > 0 && (
            <div>
              <h3 className="text-sm font-medium text-gray-700 mb-2">Recently Downloaded Series</h3>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2">
                {recentSeries.map((series) => (
                  <button
                    key={series.Id}
                    onClick={() => handleSeriesSelect(series.Name)}
                    className={`p-3 text-left rounded-lg border ${
                      selectedSeries === series.Name
                        ? 'border-blue-500 bg-blue-50'
                        : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                    }`}
                  >
                    <div className="font-medium text-sm">{series.Name}</div>
                    {series.ProductionYear && (
                      <div className="text-xs text-gray-500">{series.ProductionYear}</div>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Search Results */}
          {searchResults && searchResults.length > 0 && (
            <div>
              <h3 className="text-sm font-medium text-gray-700 mb-2">Search Results</h3>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2">
                {searchResults.map((series) => (
                  <button
                    key={series.Id}
                    onClick={() => handleSeriesSelect(series.Name)}
                    className={`p-3 text-left rounded-lg border ${
                      selectedSeries === series.Name
                        ? 'border-blue-500 bg-blue-50'
                        : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                    }`}
                  >
                    <div className="font-medium text-sm">{series.Name}</div>
                    {series.ProductionYear && (
                      <div className="text-xs text-gray-500">{series.ProductionYear}</div>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Comparison Results */}
        {comparing && (
          <div className="bg-white rounded-lg shadow-sm p-6">
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
              <span className="ml-3 text-gray-600">Comparing episodes...</span>
            </div>
          </div>
        )}

        {comparison && (
          <div className="bg-white rounded-lg shadow-sm p-6">
            <div className="mb-6">
              <h2 className="text-xl font-semibold mb-4">{comparison.seriesName}</h2>
              
              {/* Summary Stats */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
                <div className="bg-gray-50 rounded-lg p-4">
                  <div className="text-sm text-gray-600">Emby 1 Episodes</div>
                  <div className="text-2xl font-bold text-gray-900">{comparison.totalEmby1Episodes}</div>
                </div>
                <div className="bg-gray-50 rounded-lg p-4">
                  <div className="text-sm text-gray-600">Emby 2 Episodes</div>
                  <div className="text-2xl font-bold text-gray-900">{comparison.totalEmby2Episodes}</div>
                </div>
                <div className={`rounded-lg p-4 ${comparison.totalMissingEpisodes > 0 ? 'bg-red-50' : 'bg-green-50'}`}>
                  <div className="text-sm text-gray-600">Missing Episodes</div>
                  <div className={`text-2xl font-bold ${comparison.totalMissingEpisodes > 0 ? 'text-red-600' : 'text-green-600'}`}>
                    {comparison.totalMissingEpisodes}
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              {comparison.totalMissingEpisodes > 0 && (
                <div className="flex gap-2 mb-4">
                  <button
                    onClick={selectAllMissing}
                    className="px-4 py-2 bg-gray-600 text-white rounded-lg hover:bg-gray-700"
                  >
                    Select All Missing
                  </button>
                  <button
                    onClick={downloadSelected}
                    disabled={selectedMissing.size === 0 || isDownloading}
                    className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                  >
                    {isDownloading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Queueing Downloads...
                      </>
                    ) : (
                      <>
                        <Download className="h-4 w-4" />
                        Download Selected ({selectedMissing.size})
                      </>
                    )}
                  </button>
                </div>
              )}

              {/* Season Breakdown */}
              <div className="space-y-2">
                {comparison.seasons.map((season) => (
                  <div key={season.seasonNumber} className="border rounded-lg">
                    <button
                      onClick={() => toggleSeason(season.seasonNumber)}
                      className="w-full px-4 py-3 flex items-center justify-between hover:bg-gray-50"
                    >
                      <div className="flex items-center gap-3">
                        {expandedSeasons.has(season.seasonNumber) ? (
                          <ChevronDown className="h-5 w-5 text-gray-500" />
                        ) : (
                          <ChevronRight className="h-5 w-5 text-gray-500" />
                        )}
                        <span className="font-medium">Season {season.seasonNumber}</span>
                        <span className="text-sm text-gray-500">
                          ({season.emby2Episodes.length}/{season.emby1Episodes.length} episodes)
                        </span>
                        {season.missingEpisodes.length > 0 && (
                          <span className="px-2 py-1 bg-red-100 text-red-700 text-xs rounded-full">
                            {season.missingEpisodes.length} missing
                          </span>
                        )}
                      </div>
                    </button>

                    {expandedSeasons.has(season.seasonNumber) && (
                      <div className="px-4 pb-4">
                        {/* Missing Episodes */}
                        {season.missingEpisodes.length > 0 && (
                          <div className="mb-4">
                            <h4 className="text-sm font-medium text-red-600 mb-2 flex items-center gap-2">
                              <AlertTriangle className="h-4 w-4" />
                              Missing Episodes
                            </h4>
                            <div className="space-y-1">
                              {season.missingEpisodes.map((episode) => (
                                <div
                                  key={episode.Id}
                                  className="flex items-center gap-3 p-2 bg-red-50 rounded-lg"
                                >
                                  <input
                                    type="checkbox"
                                    checked={selectedMissing.has(episode.Id)}
                                    onChange={() => toggleEpisodeSelection(episode.Id)}
                                    className="rounded border-gray-300"
                                  />
                                  <div className="flex-1">
                                    <div className="font-medium text-sm">
                                      Episode {episode.IndexNumber}: {episode.Name}
                                    </div>
                                    {episode.Overview && (
                                      <div className="text-xs text-gray-600 line-clamp-2">
                                        {episode.Overview}
                                      </div>
                                    )}
                                  </div>
                                  <XCircle className="h-4 w-4 text-red-500" />
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Matched Episodes */}
                        {season.matchedEpisodes.length > 0 && (
                          <div>
                            <h4 className="text-sm font-medium text-green-600 mb-2 flex items-center gap-2">
                              <CheckCircle className="h-4 w-4" />
                              Available Episodes
                            </h4>
                            <div className="space-y-1">
                              {season.matchedEpisodes.map(({ emby1, emby2 }) => (
                                <div
                                  key={emby1.Id}
                                  className="flex items-center gap-3 p-2 bg-green-50 rounded-lg"
                                >
                                  <CheckCircle className="h-4 w-4 text-green-500" />
                                  <div className="flex-1">
                                    <div className="font-medium text-sm">
                                      Episode {emby1.IndexNumber}: {emby1.Name}
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Info Box */}
        <div className="mt-6 bg-blue-50 border border-blue-200 rounded-lg p-4">
          <div className="flex items-start gap-3">
            <Info className="h-5 w-5 text-blue-600 mt-0.5" />
            <div className="text-sm text-blue-900">
              <p className="font-medium mb-1">How it works:</p>
              <ul className="list-disc list-inside space-y-1 text-blue-800">
                <li>Select a series that has been downloaded to Emby 2</li>
                <li>The system compares all episodes between Emby 1 and Emby 2</li>
                <li>Missing episodes are highlighted and can be downloaded</li>
                <li>Downloads are queued and processed automatically</li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default MissingEpisodeFinder;

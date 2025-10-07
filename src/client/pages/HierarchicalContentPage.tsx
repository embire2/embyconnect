import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { 
  Film, 
  Tv, 
  ChevronRight,
  ChevronDown,
  ToggleLeft,
  ToggleRight,
  Calendar,
  PlayCircle
} from 'lucide-react';
import { contentApi, SeriesSummary, SeasonSummary, MovieSummary, EpisodeSummary } from '../lib/api';

interface ContentMetadata {
  year?: number;
  [key: string]: unknown;
}

const HierarchicalContentPage: React.FC = () => {
  const queryClient = useQueryClient();
  const [expandedSeries, setExpandedSeries] = useState<Set<string>>(new Set());
  const [expandedSeasons, setExpandedSeasons] = useState<Set<string>>(new Set());
  const [activeTab, setActiveTab] = useState<'series' | 'movies'>('series');
  const [bulkSyncLoading, setBulkSyncLoading] = useState(false);

  const { data: seriesData, isLoading: seriesLoading } = useQuery<SeriesSummary[]>({
    queryKey: ['series'],
    queryFn: () => contentApi.getSeries(),
    enabled: activeTab === 'series'
  });

  const { data: moviesData, isLoading: moviesLoading } = useQuery<MovieSummary[]>({
    queryKey: ['movies'],
    queryFn: () => contentApi.getMovies(),
    enabled: activeTab === 'movies'
  });

  const toggleSeriesMutation = useMutation({
    mutationFn: ({ seriesId, enabled }: { seriesId: string, enabled: boolean }) =>
      contentApi.toggleSeries(seriesId, enabled),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['series'] });
      queryClient.invalidateQueries({ queryKey: ['syncStatus'] });
    },
  });

  const toggleSeasonMutation = useMutation({
    mutationFn: ({ seasonId, enabled }: { seasonId: string, enabled: boolean }) =>
      contentApi.toggleSeason(seasonId, enabled),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['seasons'] });
      queryClient.invalidateQueries({ queryKey: ['syncStatus'] });
    },
  });

  const toggleSeries = (seriesId: string) => {
    setExpandedSeries(prev => {
      const newSet = new Set(prev);
      if (newSet.has(seriesId)) {
        newSet.delete(seriesId);
      } else {
        newSet.add(seriesId);
      }
      return newSet;
    });
  };

  const toggleSeason = (seasonId: string) => {
    setExpandedSeasons(prev => {
      const newSet = new Set(prev);
      if (newSet.has(seasonId)) {
        newSet.delete(seasonId);
      } else {
        newSet.add(seasonId);
      }
      return newSet;
    });
  };

  const getMetadata = (metadataStr: string): ContentMetadata => {
    try {
      const parsed = JSON.parse(metadataStr);
      return typeof parsed === 'object' && parsed !== null ? (parsed as ContentMetadata) : {};
    } catch {
      return {};
    }
  };

  const formatDate = (dateStr?: string) => {
    if (!dateStr) return '';
    try {
      const date = new Date(dateStr);
      return date.toLocaleDateString('en-US', { 
        year: 'numeric', 
        month: 'short', 
        day: 'numeric' 
      });
    } catch {
      return '';
    }
  };

  const SeriesRow: React.FC<{ series: SeriesSummary }> = ({ series }) => {
    const isExpanded = expandedSeries.has(series.emby1_item_id);
    const metadata = getMetadata(series.metadata);

    const { data: seasons } = useQuery<SeasonSummary[]>({
      queryKey: ['seasons', series.emby1_item_id],
      queryFn: () => contentApi.getSeasons(series.emby1_item_id),
      enabled: isExpanded
    });

    return (
      <div className="border rounded-lg bg-white shadow-sm mb-2">
        <div className="p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3 flex-1">
              <button
                onClick={() => toggleSeries(series.emby1_item_id)}
                className="p-1 hover:bg-gray-100 rounded"
              >
                {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              </button>
              <Tv className="h-5 w-5 text-blue-500" />
              <div className="flex-1">
                <h3 className="font-semibold">{series.name}</h3>
                <p className="text-sm text-gray-600">
                  {series.season_count} season{series.season_count !== 1 ? 's' : ''}, 
                  {' '}{series.episode_count} episode{series.episode_count !== 1 ? 's' : ''}
                </p>
                {metadata.year && (
                  <p className="text-xs text-gray-500">Year: {metadata.year}</p>
                )}
              </div>
            </div>
            <button
              onClick={() => toggleSeriesMutation.mutate({ 
                seriesId: series.emby1_item_id, 
                enabled: !series.is_enabled 
              })}
              className={`flex items-center gap-2 px-3 py-1 rounded-lg text-sm ${
                series.is_enabled 
                  ? 'bg-green-100 text-green-700 hover:bg-green-200' 
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              {series.is_enabled ? <ToggleRight className="h-4 w-4" /> : <ToggleLeft className="h-4 w-4" />}
              {series.is_enabled ? 'Enabled' : 'Disabled'}
            </button>
          </div>
        </div>
        
        {isExpanded && seasons && (
          <div className="border-t px-4 py-2 bg-gray-50">
            <div className="ml-8">
              {seasons.map((season) => (
                <SeasonRow key={season.emby1_item_id} season={season} />
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  const SeasonRow: React.FC<{ season: SeasonSummary }> = ({ season }) => {
    const isExpanded = expandedSeasons.has(season.emby1_item_id);

    const { data: episodes } = useQuery<EpisodeSummary[]>({
      queryKey: ['episodes', season.emby1_item_id],
      queryFn: () => contentApi.getEpisodes(season.emby1_item_id),
      enabled: isExpanded
    });

    return (
      <div className="mb-2">
        <div className="flex items-center justify-between p-2 hover:bg-gray-100 rounded">
          <div className="flex items-center gap-2 flex-1">
            <button
              onClick={() => toggleSeason(season.emby1_item_id)}
              className="p-1 hover:bg-gray-200 rounded"
            >
              {isExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            </button>
            <div className="flex-1">
              <p className="font-medium text-sm">{season.name}</p>
              {season.episode_count !== undefined && (
                <p className="text-xs text-gray-600">
                  {season.episode_count} episode{season.episode_count !== 1 ? 's' : ''}
                </p>
              )}
            </div>
          </div>
          <button
            onClick={() => toggleSeasonMutation.mutate({ 
              seasonId: season.emby1_item_id, 
              enabled: !season.is_enabled 
            })}
            className={`px-2 py-1 rounded text-xs ${
              season.is_enabled 
                ? 'bg-green-100 text-green-700' 
                : 'bg-gray-100 text-gray-700'
            }`}
          >
            {season.is_enabled ? 'Enabled' : 'Disabled'}
          </button>
        </div>
        
        {isExpanded && episodes && (
          <div className="ml-8 mt-1">
            {episodes.map((episode) => (
              <div key={episode.emby1_item_id} className="flex items-center gap-2 p-1 text-xs text-gray-600">
                <PlayCircle className="h-3 w-3" />
                <span>{episode.name}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  const MovieRow: React.FC<{ movie: MovieSummary }> = ({ movie }) => {
    const metadata = getMetadata(movie.metadata);
    
    return (
      <div className="flex items-center justify-between p-4 border rounded-lg bg-white shadow-sm mb-2 hover:shadow-md transition-shadow">
        <div className="flex items-center gap-3 flex-1">
          <Film className="h-5 w-5 text-purple-500" />
          <div className="flex-1">
            <h3 className="font-semibold">{movie.name}</h3>
            <div className="flex items-center gap-4 text-sm text-gray-600">
              {metadata.year && <span>Year: {metadata.year}</span>}
              {movie.premiere_date && (
                <span className="flex items-center gap-1">
                  <Calendar className="h-3 w-3" />
                  {formatDate(movie.premiere_date)}
                </span>
              )}
              {metadata.rating && <span>★ {metadata.rating.toFixed(1)}</span>}
            </div>
          </div>
        </div>
        <button
          onClick={() => contentApi.toggleContent(movie.emby1_item_id)}
          className={`flex items-center gap-2 px-3 py-1 rounded-lg text-sm ${
            movie.is_enabled 
              ? 'bg-green-100 text-green-700 hover:bg-green-200' 
              : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
          }`}
        >
          {movie.is_enabled ? <ToggleRight className="h-4 w-4" /> : <ToggleLeft className="h-4 w-4" />}
          {movie.is_enabled ? 'Enabled' : 'Disabled'}
        </button>
      </div>
    );
  };

  const handleBulkToggle = async (enable: boolean) => {
    setBulkSyncLoading(true);
    try {
      if (activeTab === 'series' && seriesData) {
        for (const series of seriesData) {
          if (series.is_enabled !== enable) {
            await toggleSeriesMutation.mutateAsync({ seriesId: series.emby1_item_id, enabled: enable });
          }
        }
      } else if (activeTab === 'movies' && moviesData) {
        for (const movie of moviesData) {
          if (movie.is_enabled !== enable) {
            await contentApi.toggleContent(movie.emby1_item_id);
          }
        }
      }
      queryClient.invalidateQueries();
    } catch (error) {
      console.error('Bulk sync error:', error);
    } finally {
      setBulkSyncLoading(false);
    }
  };

  return (
    <div className="p-6">
      <div className="mb-6">
        <h1 className="text-2xl font-bold mb-4">Content Library</h1>
        
        <div className="flex justify-between items-center mb-6">
          <div className="flex gap-2">
            <button
              onClick={() => setActiveTab('series')}
              className={`px-4 py-2 rounded-lg font-medium ${
                activeTab === 'series' 
                  ? 'bg-blue-500 text-white' 
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              TV Series
            </button>
            <button
              onClick={() => setActiveTab('movies')}
              className={`px-4 py-2 rounded-lg font-medium ${
                activeTab === 'movies' 
                  ? 'bg-purple-500 text-white' 
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              Movies
            </button>
          </div>
          
          <div className="flex gap-2">
            <button
              onClick={() => handleBulkToggle(true)}
              disabled={bulkSyncLoading}
              className="px-4 py-2 bg-green-500 text-white rounded-lg hover:bg-green-600 disabled:opacity-50"
            >
              Enable All {activeTab === 'series' ? 'Series' : 'Movies'}
            </button>
            <button
              onClick={() => handleBulkToggle(false)}
              disabled={bulkSyncLoading}
              className="px-4 py-2 bg-red-500 text-white rounded-lg hover:bg-red-600 disabled:opacity-50"
            >
              Disable All {activeTab === 'series' ? 'Series' : 'Movies'}
            </button>
          </div>
        </div>
      </div>

      {activeTab === 'series' && (
        <div>
          {seriesLoading ? (
            <div className="text-center py-8">Loading series...</div>
          ) : seriesData && seriesData.length > 0 ? (
            seriesData.map((series: SeriesItem) => (
              <SeriesRow key={series.emby1_item_id} series={series} />
            ))
          ) : (
            <div className="text-center py-8 text-gray-500">
              No series found. Run content discovery to populate the library.
            </div>
          )}
        </div>
      )}

      {activeTab === 'movies' && (
        <div>
          {moviesLoading ? (
            <div className="text-center py-8">Loading movies...</div>
          ) : moviesData && moviesData.length > 0 ? (
            moviesData.map((movie: MovieItem) => (
              <MovieRow key={movie.emby1_item_id} movie={movie} />
            ))
          ) : (
            <div className="text-center py-8 text-gray-500">
              No movies found. Run content discovery to populate the library.
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default HierarchicalContentPage;

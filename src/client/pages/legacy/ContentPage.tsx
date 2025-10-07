import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { 
  Search, 
  Film, 
  Tv, 
  Music, 
  Folder,
  ToggleLeft,
  ToggleRight,
  Trash2,
  CheckCircle,
  XCircle,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  RefreshCw
} from 'lucide-react';
import { contentApi, SyncedContent } from '../lib/api';

const ContentPage: React.FC = () => {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('');
  const [enabledFilter, setEnabledFilter] = useState<boolean | undefined>(undefined);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10); // Changed default to 10 for better performance

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setCurrentPage(1); // Reset to first page on search
    }, 500);
    return () => clearTimeout(timer);
  }, [search]);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['content', debouncedSearch, typeFilter, enabledFilter, currentPage, itemsPerPage],
    queryFn: () => contentApi.getContent({ 
      search: debouncedSearch || undefined, 
      type: typeFilter || undefined,
      enabled: enabledFilter,
      page: currentPage,
      limit: itemsPerPage
    }),
  });

  const toggleMutation = useMutation({
    mutationFn: contentApi.toggleContent,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['content'] });
      queryClient.invalidateQueries({ queryKey: ['syncStatus'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: contentApi.deleteContent,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['content'] });
      queryClient.invalidateQueries({ queryKey: ['syncStatus'] });
    },
  });

  const getItemIcon = (type: string) => {
    switch (type) {
      case 'Movie':
        return <Film className="h-5 w-5" />;
      case 'Series':
      case 'Episode':
        return <Tv className="h-5 w-5" />;
      case 'Audio':
      case 'MusicAlbum':
        return <Music className="h-5 w-5" />;
      default:
        return <Folder className="h-5 w-5" />;
    }
  };

  const getMetadata = (item: SyncedContent) => {
    try {
      return JSON.parse(item.metadata);
    } catch {
      return {};
    }
  };

  const handlePageChange = (page: number) => {
    if (page >= 1 && page <= (data?.pagination.totalPages || 1)) {
      setCurrentPage(page);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const renderPagination = () => {
    if (!data?.pagination || data.pagination.totalPages <= 1) return null;

    const { currentPage: page, totalPages } = data.pagination;
    const pages = [];
    const maxPagesToShow = 5;
    
    let startPage = Math.max(1, page - Math.floor(maxPagesToShow / 2));
    let endPage = Math.min(totalPages, startPage + maxPagesToShow - 1);
    
    if (endPage - startPage + 1 < maxPagesToShow) {
      startPage = Math.max(1, endPage - maxPagesToShow + 1);
    }

    for (let i = startPage; i <= endPage; i++) {
      pages.push(i);
    }

    return (
      <div className="flex items-center justify-between mt-6">
        <div className="text-sm text-gray-600">
          Showing {((page - 1) * itemsPerPage) + 1} - {Math.min(page * itemsPerPage, data.pagination.totalItems)} of {data.pagination.totalItems} items
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => handlePageChange(1)}
            disabled={page === 1}
            className="p-2 rounded-lg hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed"
            title="First page"
          >
            <ChevronsLeft className="h-4 w-4" />
          </button>
          <button
            onClick={() => handlePageChange(page - 1)}
            disabled={page === 1}
            className="p-2 rounded-lg hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed"
            title="Previous page"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          
          {startPage > 1 && (
            <>
              <button
                onClick={() => handlePageChange(1)}
                className="px-3 py-1 rounded-lg hover:bg-gray-100"
              >
                1
              </button>
              {startPage > 2 && <span className="px-2">...</span>}
            </>
          )}
          
          {pages.map(pageNum => (
            <button
              key={pageNum}
              onClick={() => handlePageChange(pageNum)}
              className={`px-3 py-1 rounded-lg ${
                pageNum === page
                  ? 'bg-primary-600 text-white'
                  : 'hover:bg-gray-100'
              }`}
            >
              {pageNum}
            </button>
          ))}
          
          {endPage < totalPages && (
            <>
              {endPage < totalPages - 1 && <span className="px-2">...</span>}
              <button
                onClick={() => handlePageChange(totalPages)}
                className="px-3 py-1 rounded-lg hover:bg-gray-100"
              >
                {totalPages}
              </button>
            </>
          )}
          
          <button
            onClick={() => handlePageChange(page + 1)}
            disabled={page === totalPages}
            className="p-2 rounded-lg hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed"
            title="Next page"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            onClick={() => handlePageChange(totalPages)}
            disabled={page === totalPages}
            className="p-2 rounded-lg hover:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed"
            title="Last page"
          >
            <ChevronsRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900">Content Library</h1>
        <button
          onClick={() => refetch()}
          className="btn btn-secondary flex items-center gap-2"
        >
          <RefreshCw className="h-4 w-4" />
          Refresh
        </button>
      </div>

      <div className="card">
        <div className="flex flex-col sm:flex-row gap-4">
          <div className="relative flex-1">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <Search className="h-5 w-5 text-gray-400" />
            </div>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.currentTarget.value)}
              className="input pl-10"
              placeholder="Search by name, ID, or metadata..."
            />
          </div>
          <select
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.currentTarget.value);
              setCurrentPage(1);
            }}
            className="input"
          >
            <option value="">All Types</option>
            <option value="Movie">Movies</option>
            <option value="Series">Series</option>
            <option value="Episode">Episodes</option>
            <option value="Audio">Audio</option>
            <option value="MusicAlbum">Albums</option>
            <option value="BoxSet">Box Sets</option>
            <option value="Folder">Folders</option>
          </select>
          <select
            value={enabledFilter === undefined ? '' : enabledFilter.toString()}
            onChange={(e) => {
              setEnabledFilter(e.currentTarget.value === '' ? undefined : e.currentTarget.value === 'true');
              setCurrentPage(1);
            }}
            className="input"
          >
            <option value="">All Status</option>
            <option value="true">Enabled</option>
            <option value="false">Disabled</option>
          </select>
          <select
            value={itemsPerPage}
            onChange={(e) => {
              setItemsPerPage(parseInt(e.currentTarget.value));
              setCurrentPage(1);
            }}
            className="input"
          >
            <option value="10">10 per page</option>
            <option value="25">25 per page</option>
            <option value="50">50 per page</option>
            <option value="100">100 per page</option>
          </select>
        </div>
      </div>

      {data?.pagination && (
        <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
          <p className="text-sm text-blue-800">
            Total items discovered: <strong>{data.pagination.totalItems}</strong> | 
            Enabled: <strong>{data.items.filter(i => i.is_enabled).length}</strong> | 
            Synced: <strong>{data.items.filter(i => i.is_synced).length}</strong>
          </p>
        </div>
      )}

      {isLoading ? (
        <div className="card">
          <div className="flex items-center justify-center py-8">
            <RefreshCw className="h-8 w-8 animate-spin text-primary-600" />
          </div>
        </div>
      ) : data && data.items.length > 0 ? (
        <>
          <div className="grid gap-4">
            {data.items.map((item) => {
              const metadata = getMetadata(item);
              return (
                <div key={item.id} className="card">
                  <div className="flex items-start justify-between">
                    <div className="flex items-start gap-4 flex-1">
                      <div className="flex-shrink-0 mt-1">
                        {getItemIcon(item.type)}
                      </div>
                      <div className="flex-1 min-w-0">
                        <h3 className="font-semibold text-gray-900">{item.name}</h3>
                        <div className="flex flex-wrap items-center gap-4 mt-2 text-sm text-gray-600">
                          <span className="flex items-center gap-1">
                            <span className="font-medium">Type:</span> {item.type}
                          </span>
                          <span className="flex items-center gap-1">
                            <span className="font-medium">ID:</span> 
                            <code className="text-xs bg-gray-100 px-1 py-0.5 rounded">
                              {item.emby1_item_id.substring(0, 8)}...
                            </code>
                          </span>
                          {metadata.year && (
                            <span className="flex items-center gap-1">
                              <span className="font-medium">Year:</span> {metadata.year}
                            </span>
                          )}
                          {metadata.rating && (
                            <span className="flex items-center gap-1">
                              <span className="font-medium">Rating:</span> {metadata.rating.toFixed(1)}
                            </span>
                          )}
                          <span className="flex items-center gap-1">
                            {item.is_synced ? (
                              <>
                                <CheckCircle className="h-4 w-4 text-green-600" />
                                <span className="text-green-600">Synced</span>
                              </>
                            ) : (
                              <>
                                <XCircle className="h-4 w-4 text-gray-400" />
                                <span className="text-gray-600">Not synced</span>
                              </>
                            )}
                          </span>
                        </div>
                        {metadata.overview && (
                          <p className="mt-2 text-sm text-gray-600 line-clamp-2">
                            {metadata.overview}
                          </p>
                        )}
                        {metadata.genres && metadata.genres.length > 0 && (
                          <div className="flex flex-wrap gap-2 mt-2">
                            {metadata.genres.slice(0, 5).map((genre: string) => (
                              <span
                                key={genre}
                                className="inline-flex items-center px-2 py-1 rounded-md bg-gray-100 text-xs text-gray-700"
                              >
                                {genre}
                              </span>
                            ))}
                            {metadata.genres.length > 5 && (
                              <span className="inline-flex items-center px-2 py-1 rounded-md bg-gray-100 text-xs text-gray-700">
                                +{metadata.genres.length - 5} more
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 ml-4">
                      <button
                        onClick={() => toggleMutation.mutate(item.id)}
                        className={`p-2 rounded-lg transition-colors ${
                          item.is_enabled
                            ? 'text-green-600 hover:bg-green-50'
                            : 'text-gray-400 hover:bg-gray-100'
                        }`}
                        title={item.is_enabled ? 'Disable sync' : 'Enable sync'}
                      >
                        {item.is_enabled ? (
                          <ToggleRight className="h-5 w-5" />
                        ) : (
                          <ToggleLeft className="h-5 w-5" />
                        )}
                      </button>
                      <button
                        onClick={() => {
                          if (confirm(`Delete "${item.name}" from sync list?`)) {
                            deleteMutation.mutate(item.id);
                          }
                        }}
                        className="p-2 rounded-lg text-red-600 hover:bg-red-50 transition-colors"
                        title="Delete"
                      >
                        <Trash2 className="h-5 w-5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          {renderPagination()}
        </>
      ) : (
        <div className="card">
          <p className="text-center text-gray-600">
            {debouncedSearch || typeFilter || enabledFilter !== undefined
              ? 'No content found matching your filters.'
              : 'No content found. Run "Discover Content" from the dashboard to scan Emby Server 1.'}
          </p>
        </div>
      )}
    </div>
  );
};

export default ContentPage;
import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Download,
  X,
  RefreshCw,
  CheckCircle,
  XCircle,
  AlertCircle,
  Clock,
  HardDrive,
  TrendingUp,
  FileText
} from 'lucide-react';

interface DownloadJob {
  id: string;
  item_id: string;
  item_name: string;
  series_name?: string;
  series_id?: string;
  season_number?: number;
  episode_number?: number;
  source_url: string;
  target_path: string;
  target_directory?: string;
  target_drive?: string;
  target_drive_name?: string;
  library_id?: string;
  library_name?: string;
  library_type?: string;
  file_size?: number;
  downloaded_bytes: number;
  status: 'pending' | 'downloading' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  speed?: number;
  eta?: string | null;
  retry_count: number;
  max_retries: number;
  error_message?: string;
  error?: string;
  started_at?: string;
  completed_at?: string;
  created_at: string;
  updated_at?: string;
}

interface DownloadStats {
  totalJobs: number;
  completedJobs: number;
  failedJobs: number;
  pendingJobs: number;
  activeJobs: number;
  totalBytesDownloaded: number;
  averageSpeed: number;
  successRate: number;
}

interface PaginationInfo {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  itemsPerPage: number;
  hasNext: boolean;
  hasPrev: boolean;
}

interface DownloadHistoryResponse {
  items: DownloadJob[];
  pagination: PaginationInfo;
}

interface LegacyDownloadJob {
  seriesName?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  itemName?: string;
  downloadedBytes?: number;
  fileSize?: number;
  speed?: number;
  progress?: number;
  eta?: string | null;
  libraryName?: string;
  libraryType?: string;
  libraryId?: string;
  targetDriveName?: string;
  targetDrive?: string;
  targetDirectory?: string;
  targetPath?: string;
  sourceUrl?: string;
  createdAt?: string;
  startedAt?: string;
  updatedAt?: string;
  status?: DownloadJob['status'];
  errorMessage?: string;
  error?: string;
  maxRetries?: number;
  retryCount?: number;
  completedAt?: string;
}

const DownloadDashboard: React.FC = () => {
  const queryClient = useQueryClient();
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [historyPageSize, setHistoryPageSize] = useState<'10' | '25' | '50' | '100' | 'all'>('10');
  const [historyPage, setHistoryPage] = useState(1);

  // Fetch download statistics
  const { data: stats } = useQuery<DownloadStats>({
    queryKey: ['download-stats'],
    queryFn: async () => {
      const response = await fetch('/api/downloads/stats', {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      const data: DownloadStats = await response.json();
      return data;
    },
    refetchInterval: autoRefresh ? 5000 : false
  });

  // Fetch active downloads
  const { data: activeDownloads } = useQuery<DownloadJob[]>({
    queryKey: ['active-downloads'],
    queryFn: async () => {
      console.log('=== FETCHING ACTIVE DOWNLOADS ===');
      const response = await fetch('/api/downloads/active', {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      const data: DownloadJob[] = await response.json();
      console.log(`Received ${data.length} active downloads:`, data);
      data.forEach((download, index) => {
        console.log(`Active Download ${index + 1}:`, {
          id: download.id,
          name: download.item_name,
          status: download.status,
          progress: download.progress,
          speed: download.speed,
          file_size: download.file_size,
          downloaded_bytes: download.downloaded_bytes
        });
      });
      return data;
    },
    refetchInterval: autoRefresh ? 1000 : false // Update every second for live status
  });

  const historyLimitParam = historyPageSize === 'all' ? 'all' : historyPageSize;

  // Fetch download history
  const { data: downloadHistory } = useQuery<DownloadHistoryResponse>({
    queryKey: ['download-history', historyLimitParam, historyPage, autoRefresh],
    queryFn: async () => {
      const params = new URLSearchParams();
      params.set('limit', historyLimitParam);
      if (historyLimitParam !== 'all') {
        params.set('page', historyPage.toString());
      }

      const response = await fetch(`/api/downloads/history?${params.toString()}`, {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });

      if (!response.ok) {
        throw new Error('Failed to fetch download history');
      }

      const data: DownloadHistoryResponse = await response.json();
      return data;
    },
    refetchInterval: autoRefresh ? 2000 : false // Update every 2 seconds
  });

  useEffect(() => {
    if (historyLimitParam === 'all') {
      if (historyPage !== 1) {
        setHistoryPage(1);
      }
      return;
    }

    const totalPages = downloadHistory?.pagination?.totalPages ?? 1;
    if (historyPage > totalPages) {
      setHistoryPage(totalPages || 1);
    }
  }, [historyLimitParam, historyPage, downloadHistory?.pagination?.totalPages]);

  const historyPagination = downloadHistory?.pagination;
  const historyItems = downloadHistory?.items ?? [];
  const historyHasPagination = historyPageSize !== 'all' && (historyPagination?.totalPages ?? 1) > 1;
  const historyLoaded = Boolean(downloadHistory);

  const historyRangeStart = historyPagination && historyPagination.totalItems > 0
    ? (historyPagination.itemsPerPage * (historyPagination.currentPage - 1)) + 1
    : historyItems.length > 0 ? 1 : 0;
  const historyRangeEnd = historyPagination && historyPagination.totalItems > 0
    ? Math.min(historyPagination.currentPage * historyPagination.itemsPerPage, historyPagination.totalItems)
    : historyItems.length;

  const handleHistoryPageSizeChange = (value: '10' | '25' | '50' | '100' | 'all') => {
    setHistoryPageSize(value);
    setHistoryPage(1);
  };

  const goToHistoryPage = (page: number) => {
    if (!historyPagination) return;
    const clamped = Math.min(Math.max(page, 1), historyPagination.totalPages || 1);
    setHistoryPage(clamped);
  };

  // Cancel download mutation
  const cancelDownload = useMutation({
    mutationFn: async (jobId: string) => {
      const response = await fetch(`/api/downloads/${jobId}/cancel`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['active-downloads'] });
      queryClient.invalidateQueries({ queryKey: ['download-history'] });
    }
  });

  // Retry failed downloads mutation
  const retryFailed = useMutation({
    mutationFn: async () => {
      const response = await fetch('/api/downloads/retry-failed', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['download-history'] });
      queryClient.invalidateQueries({ queryKey: ['download-stats'] });
    }
  });

  const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const formatSpeed = (bytesPerSecond: number): string => {
    if (!bytesPerSecond) return '0 B/s';
    return formatBytes(bytesPerSecond) + '/s';
  };

  const formatDuration = (startTime: string, endTime?: string): string => {
    const start = new Date(startTime).getTime();
    const end = endTime ? new Date(endTime).getTime() : Date.now();
    const duration = Math.floor((end - start) / 1000);
    
    if (duration < 60) return `${duration}s`;
    if (duration < 3600) return `${Math.floor(duration / 60)}m ${duration % 60}s`;
    return `${Math.floor(duration / 3600)}h ${Math.floor((duration % 3600) / 60)}m`;
  };

  const formatDateTime = (value?: string | null): string => {
    if (!value) return 'Unknown';
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      return value;
    }
    return parsed.toLocaleString();
  };

  const getStatusColor = (status: string): string => {
    switch (status) {
      case 'completed': return 'text-green-600';
      case 'downloading': return 'text-blue-600';
      case 'failed': return 'text-red-600';
      case 'cancelled': return 'text-gray-600';
      case 'pending': return 'text-yellow-600';
      default: return 'text-gray-600';
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'completed': return <CheckCircle className="h-4 w-4" />;
      case 'downloading': return <Download className="h-4 w-4 animate-pulse" />;
      case 'failed': return <XCircle className="h-4 w-4" />;
      case 'cancelled': return <X className="h-4 w-4" />;
      case 'pending': return <Clock className="h-4 w-4" />;
      default: return <AlertCircle className="h-4 w-4" />;
    }
  };

  const pickValue = <T,>(...values: (T | undefined | null)[]): T | undefined => {
    for (const value of values) {
      if (value !== undefined && value !== null) {
        return value;
      }
    }
    return undefined;
  };

  return (
    <div className="p-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="mb-8">
        <div className="flex justify-between items-start">
          <div>
            <h1 className="text-3xl font-bold mb-2">Download Manager</h1>
            <p className="text-gray-600">Monitor and manage content downloads from Emby Server 1</p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => setAutoRefresh(!autoRefresh)}
              className={`px-4 py-2 rounded-lg flex items-center gap-2 ${
                autoRefresh ? 'bg-green-500 text-white' : 'bg-gray-200 text-gray-700'
              }`}
            >
              <RefreshCw className={`h-4 w-4 ${autoRefresh ? 'animate-spin' : ''}`} />
              {autoRefresh ? 'Auto-refresh ON' : 'Auto-refresh OFF'}
            </button>
            <button
              onClick={() => retryFailed.mutate()}
              className="px-4 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600 flex items-center gap-2"
              disabled={retryFailed.isPending}
            >
              <RefreshCw className="h-4 w-4" />
              Retry Failed
            </button>
          </div>
        </div>
      </div>

      {/* Statistics Cards */}
      {stats && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
          <div className="bg-white rounded-lg shadow p-6">
            <div className="flex items-center justify-between mb-2">
              <span className="text-gray-600">Total Downloads</span>
              <FileText className="h-5 w-5 text-gray-400" />
            </div>
            <div className="text-2xl font-bold">{stats.totalJobs}</div>
            <div className="text-sm text-gray-500 mt-1">
              {stats.activeJobs} active
            </div>
          </div>

          <div className="bg-white rounded-lg shadow p-6">
            <div className="flex items-center justify-between mb-2">
              <span className="text-gray-600">Success Rate</span>
              <TrendingUp className="h-5 w-5 text-green-500" />
            </div>
            <div className="text-2xl font-bold">{stats.successRate.toFixed(1)}%</div>
            <div className="text-sm text-gray-500 mt-1">
              {stats.completedJobs} completed
            </div>
          </div>

          <div className="bg-white rounded-lg shadow p-6">
            <div className="flex items-center justify-between mb-2">
              <span className="text-gray-600">Data Downloaded</span>
              <HardDrive className="h-5 w-5 text-blue-500" />
            </div>
            <div className="text-2xl font-bold">{formatBytes(stats.totalBytesDownloaded)}</div>
            <div className="text-sm text-gray-500 mt-1">
              {stats.pendingJobs} pending
            </div>
          </div>

          <div className="bg-white rounded-lg shadow p-6">
            <div className="flex items-center justify-between mb-2">
              <span className="text-gray-600">Failed Downloads</span>
              <AlertCircle className="h-5 w-5 text-red-500" />
            </div>
            <div className="text-2xl font-bold">{stats.failedJobs}</div>
            <div className="text-sm text-gray-500 mt-1">
              {stats.failedJobs > 0 ? 'Click retry to restart' : 'All good!'}
            </div>
          </div>
        </div>
      )}

      {/* Active Downloads */}
      {activeDownloads && activeDownloads.length > 0 && (
        <div className="mb-8">
          <h2 className="text-xl font-semibold mb-4">Active Downloads</h2>
          <div className="space-y-3">
            {activeDownloads.map((job) => {
              const legacyJob = job as Partial<LegacyDownloadJob>;
              const seriesName = pickValue(job.series_name, legacyJob.seriesName);
              const seasonNumber = pickValue(job.season_number, legacyJob.seasonNumber);
              const episodeNumber = pickValue(job.episode_number, legacyJob.episodeNumber);
              const itemName = pickValue(job.item_name, legacyJob.itemName) || 'Unknown Content';
              const seasonEpisodeLabel = seasonNumber !== undefined && episodeNumber !== undefined
                ? `S${String(seasonNumber).padStart(2, '0')}E${String(episodeNumber).padStart(2, '0')}`
                : undefined;
              const headerTitle = seriesName && seasonEpisodeLabel
                ? `${seriesName} - ${seasonEpisodeLabel}`
                : seriesName || itemName;
              const headerSubtitle = seriesName ? itemName : undefined;
              const downloadedBytes = pickValue(job.downloaded_bytes, legacyJob.downloadedBytes) ?? 0;
              const fileSize = pickValue(job.file_size, legacyJob.fileSize);
              const speed = pickValue(job.speed, legacyJob.speed) ?? 0;
              const progressRaw = pickValue(job.progress, legacyJob.progress) ?? 0;
              const progressValue = typeof progressRaw === 'number' ? progressRaw : parseFloat(String(progressRaw));
              const eta = pickValue(job.eta, legacyJob.eta);
              const libraryName = pickValue(job.library_name, legacyJob.libraryName);
              const libraryType = pickValue(job.library_type, legacyJob.libraryType);
              const libraryId = pickValue(job.library_id, legacyJob.libraryId);
              const targetDriveName = pickValue(job.target_drive_name, legacyJob.targetDriveName);
              const targetDrivePath = pickValue(job.target_drive, legacyJob.targetDrive);
              const targetDirectory = pickValue(job.target_directory, legacyJob.targetDirectory);
              const targetPath = pickValue(job.target_path, legacyJob.targetPath);
              const sourceUrl = pickValue(job.source_url, legacyJob.sourceUrl);
              const createdAt = pickValue(job.created_at, legacyJob.createdAt);
              const startedAt = pickValue(job.started_at, legacyJob.startedAt) || createdAt;
              const updatedAt = pickValue(job.updated_at, legacyJob.updatedAt);
              const bytesLabel = `${formatBytes(downloadedBytes)} / ${fileSize ? formatBytes(fileSize) : 'Unknown'}`;
              const speedLabel = speed ? formatSpeed(speed) : 'Calculating...';
              const etaLabel = eta || null;
              const driveDisplay = targetDriveName || targetDrivePath || 'Unassigned drive';
              const libraryDisplay = libraryName
                ? `${libraryName}${libraryType ? ` (${libraryType})` : ''}`
                : 'Unknown library';
              const fileName = targetPath ? targetPath.split('/').filter(Boolean).pop() || itemName : itemName;

              return (
                <div key={job.id} className="bg-white rounded-lg shadow p-4">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-3">
                      <Download className="h-5 w-5 text-blue-500 animate-pulse" />
                      <div>
                        <h3 className="font-medium text-gray-900">{headerTitle}</h3>
                        {headerSubtitle && (
                          <p className="text-sm text-gray-600">{headerSubtitle}</p>
                        )}
                        {seasonEpisodeLabel && (
                          <p className="text-xs text-gray-500">
                            Season {seasonNumber} • Episode {episodeNumber}
                          </p>
                        )}
                      </div>
                    </div>
                    <button
                      onClick={() => cancelDownload.mutate(job.id)}
                      className="px-3 py-1 bg-red-500 text-white rounded hover:bg-red-600"
                    >
                      Cancel
                    </button>
                  </div>

                  {/* Progress Bar */}
                  <div className="mb-4">
                    <div className="flex flex-wrap items-center justify-between text-sm text-gray-600 mb-1 gap-y-1">
                      <span>{bytesLabel}</span>
                      <div className="flex items-center gap-3">
                        <span>{speedLabel}</span>
                        {etaLabel && <span>ETA {etaLabel}</span>}
                      </div>
                    </div>
                    <div className="w-full bg-gray-200 rounded-full h-2">
                      <div
                        className="bg-blue-500 h-2 rounded-full transition-all duration-500"
                        style={{ width: `${Math.max(0, Math.min(progressValue || 0, 100))}%` }}
                      />
                    </div>
                    <div className="text-right text-sm text-gray-500 mt-1">
                      {Number.isFinite(progressValue) ? `${progressValue.toFixed(1)}%` : '0.0%'}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-sm text-gray-600">
                    <div>
                      <div className="text-xs uppercase text-gray-500 tracking-wide">Mounted Drive</div>
                      <div className="font-medium text-gray-800">{driveDisplay}</div>
                      {targetDrivePath && targetDriveName && targetDriveName !== targetDrivePath && (
                        <div className="text-xs text-gray-500 break-all">{targetDrivePath}</div>
                      )}
                    </div>
                    <div>
                      <div className="text-xs uppercase text-gray-500 tracking-wide">Library</div>
                      <div className="font-medium text-gray-800">{libraryDisplay}</div>
                      {libraryId && (
                        <div className="text-xs text-gray-500 break-all">ID: {libraryId}</div>
                      )}
                    </div>
                    <div>
                      <div className="text-xs uppercase text-gray-500 tracking-wide">File</div>
                      <div className="text-sm text-gray-700 break-all">{fileName}</div>
                      {targetPath && (
                        <div className="text-xs text-gray-500 break-all">Path: {targetPath}</div>
                      )}
                    </div>
                    <div>
                      <div className="text-xs uppercase text-gray-500 tracking-wide">Destination</div>
                      <div className="text-sm text-gray-700 break-all">
                        {targetDirectory || targetPath || 'Pending path resolution'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs uppercase text-gray-500 tracking-wide">Transfer</div>
                      <div className="text-sm text-gray-700">Speed: {speedLabel}</div>
                      {etaLabel && <div className="text-xs text-gray-500">ETA {etaLabel}</div>}
                    </div>
                    <div className="md:col-span-2 lg:col-span-1">
                      <div className="text-xs uppercase text-gray-500 tracking-wide">Timing</div>
                      <div className="text-sm text-gray-700">
                        Started {formatDateTime(startedAt || createdAt)}
                      </div>
                      {etaLabel && (
                        <div className="text-xs text-gray-500">ETA {etaLabel}</div>
                      )}
                      {updatedAt && (
                        <div className="text-xs text-gray-500">Updated {formatDateTime(updatedAt)}</div>
                      )}
                    </div>
                    <div className="md:col-span-2 lg:col-span-2">
                      <div className="text-xs uppercase text-gray-500 tracking-wide">Source</div>
                      <div className="text-xs text-gray-600 break-all">
                        {sourceUrl || 'Stream URL pending from server'}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Download History */}
      <div>
        <h2 className="text-xl font-semibold mb-4">Download History</h2>
        <div className="bg-white rounded-lg shadow overflow-hidden">
          <div className="px-6 py-4 border-b bg-gray-50 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="text-sm text-gray-600">
              {historyLoaded
                ? historyPagination
                  ? `Showing ${historyRangeStart}-${historyRangeEnd} of ${historyPagination.totalItems} downloads`
                  : `Showing ${historyItems.length} download${historyItems.length === 1 ? '' : 's'}`
                : 'Loading history...'}
            </div>
            <div className="flex items-center gap-3 text-sm text-gray-600">
              <label htmlFor="history-page-size" className="text-xs uppercase tracking-wide text-gray-500">
                Rows per page
              </label>
              <select
                id="history-page-size"
                value={historyPageSize}
                onChange={(e) => handleHistoryPageSizeChange(e.target.value as '10' | '25' | '50' | '100' | 'all')}
                className="input w-32"
              >
                <option value="10">10</option>
                <option value="25">25</option>
                <option value="50">50</option>
                <option value="100">100</option>
                <option value="all">All</option>
              </select>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Content
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Status
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Size
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Progress
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Duration
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {historyItems.map((job) => {
                  const legacyJob = job as Partial<LegacyDownloadJob>;
                  const seriesName = pickValue(job.series_name, legacyJob.seriesName);
                  const itemName = pickValue(job.item_name, legacyJob.itemName) || 'Unknown Content';
                  const seasonNumber = pickValue(job.season_number, legacyJob.seasonNumber);
                  const episodeNumber = pickValue(job.episode_number, legacyJob.episodeNumber);
                  const targetPath = pickValue(job.target_path, legacyJob.targetPath);
                  const targetDrivePath = pickValue(job.target_drive, legacyJob.targetDrive);
                  const targetDriveName = pickValue(job.target_drive_name, legacyJob.targetDriveName);
                  const status = pickValue(job.status, legacyJob.status) || 'pending';
                  const errorMessage = pickValue(job.error_message, job.error, legacyJob.errorMessage, legacyJob.error);
                  const fileSize = pickValue(job.file_size, legacyJob.fileSize);
                  const progressRaw = pickValue(job.progress, legacyJob.progress) ?? 0;
                  const progressValue = typeof progressRaw === 'number' ? progressRaw : parseFloat(String(progressRaw));
                  const startedAt = pickValue(job.started_at, legacyJob.startedAt);
                  const completedAt = pickValue(job.completed_at, legacyJob.completedAt);
                  const retryCount = pickValue(job.retry_count, legacyJob.retryCount) ?? 0;
                  const maxRetries = pickValue(job.max_retries, legacyJob.maxRetries) ?? 0;
                  const fileName = targetPath ? targetPath.split('/').filter(Boolean).pop() || itemName : itemName;
                  const driveLabel = targetDriveName || targetDrivePath || 'Unknown drive';

                  return (
                    <tr key={job.id} className="hover:bg-gray-50">
                      <td className="px-6 py-4">
                        <div>
                          <div className="text-sm font-medium text-gray-900">
                            {seriesName ? `${seriesName} - ${itemName}` : itemName}
                          </div>
                          {seasonNumber !== undefined && episodeNumber !== undefined && (
                            <div className="text-xs text-gray-500">
                              S{String(seasonNumber).padStart(2, '0')}E{String(episodeNumber).padStart(2, '0')}
                            </div>
                          )}
                          <div className="text-xs text-gray-500 mt-1 break-all">
                            File: {fileName}
                          </div>
                          {targetPath && (
                            <div className="text-xs text-gray-400 break-all">Path: {targetPath}</div>
                          )}
                          <div className="text-xs text-gray-500 mt-1 break-all">
                            Drive: {driveLabel}
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div className={`flex items-center gap-2 ${getStatusColor(status)}`}>
                          {getStatusIcon(status)}
                          <span className="text-sm font-medium capitalize">{status}</span>
                        </div>
                        {errorMessage && (
                          <div className="text-xs text-red-600 mt-1 break-all">{errorMessage}</div>
                        )}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                        {fileSize ? formatBytes(fileSize) : '-'}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div className="text-sm text-gray-900">{Number.isFinite(progressValue) ? `${progressValue.toFixed(1)}%` : '0.0%'}</div>
                        <div className="w-20 bg-gray-200 rounded-full h-1.5 mt-1">
                          <div
                            className={`h-1.5 rounded-full ${
                              status === 'completed' ? 'bg-green-500' :
                              status === 'failed' ? 'bg-red-500' :
                              status === 'downloading' ? 'bg-blue-500' :
                              'bg-yellow-500'
                            }`}
                            style={{ width: `${Math.max(0, Math.min(progressValue || 0, 100))}%` }}
                          />
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                        {startedAt ? formatDuration(startedAt, completedAt) : '-'}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm">
                        {status === 'failed' && (
                          <button
                            onClick={async () => {
                              try {
                                const response = await fetch(`/api/downloads/retry/${job.id}`, {
                                  method: 'POST',
                                  headers: {
                                    'Authorization': `Bearer ${localStorage.getItem('token')}`
                                  }
                                });
                                if (response.ok) {
                                  queryClient.invalidateQueries({ queryKey: ['download-history'] });
                                  queryClient.invalidateQueries({ queryKey: ['active-downloads'] });
                                }
                              } catch (error) {
                                console.error('Failed to retry download:', error);
                              }
                            }}
                            className="text-blue-600 hover:text-blue-900 font-medium"
                          >
                            Retry ({retryCount}/{maxRetries})
                          </button>
                        )}
                        {status === 'downloading' && (
                          <button
                            onClick={() => cancelDownload.mutate(job.id)}
                            className="text-red-600 hover:text-red-900"
                          >
                            Cancel
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {historyPagination && (
            <div className="px-6 py-4 border-t bg-gray-50 flex flex-col gap-3 md:flex-row md:items-center md:justify-between text-sm text-gray-600">
              <div>
                Page {historyPagination.currentPage} of {historyPagination.totalPages || 1}
              </div>
              {historyHasPagination ? (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => goToHistoryPage(historyPagination.currentPage - 1)}
                    disabled={!historyPagination.hasPrev}
                    className={`px-3 py-1 rounded border text-sm transition-colors ${historyPagination.hasPrev ? 'border-gray-300 text-gray-700 hover:bg-gray-100' : 'border-gray-200 text-gray-400 cursor-not-allowed'}`}
                  >
                    Previous
                  </button>
                  <span className="text-xs text-gray-500 uppercase tracking-wide">{historyPagination.currentPage}</span>
                  <button
                    onClick={() => goToHistoryPage(historyPagination.currentPage + 1)}
                    disabled={!historyPagination.hasNext}
                    className={`px-3 py-1 rounded border text-sm transition-colors ${historyPagination.hasNext ? 'border-gray-300 text-gray-700 hover:bg-gray-100' : 'border-gray-200 text-gray-400 cursor-not-allowed'}`}
                  >
                    Next
                  </button>
                </div>
              ) : (
                <div className="text-xs text-gray-500 uppercase tracking-wide">All results displayed</div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* No downloads message */}
      {historyLoaded && historyItems.length === 0 && (
        <div className="text-center py-12 text-gray-500">
          <Download className="h-12 w-12 mx-auto mb-4 text-gray-300" />
          <p className="text-lg">No downloads yet</p>
          <p className="text-sm mt-2">Search and select content to start downloading</p>
        </div>
      )}
    </div>
  );
};

export default DownloadDashboard;

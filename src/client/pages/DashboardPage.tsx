import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle,
  AlertCircle,
  RefreshCw,
  Search,
  Download,
  Link2,
  Activity,
  ArrowRight,
  HardDrive,
  FileSearch
} from 'lucide-react';
import { syncApi } from '../lib/api';

interface DownloadStatsSummary {
  completedJobs: number;
  failedJobs: number;
  pendingJobs: number;
  successRate: number;
  totalBytesDownloaded: number;
}

interface ActiveDownloadSummary {
  id: string;
  item_name: string;
  series_name?: string;
  progress?: number;
  downloaded_bytes?: number;
}

const DashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const { data: status, isLoading, refetch } = useQuery({
    queryKey: ['syncStatus'],
    queryFn: syncApi.getSyncStatus,
    refetchInterval: 5000,
  });

  const { data: downloadStats } = useQuery<DownloadStatsSummary>({
    queryKey: ['download-stats'],
    queryFn: async () => {
      const response = await fetch('/api/downloads/stats', {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      return response.json() as Promise<DownloadStatsSummary>;
    },
    refetchInterval: 10000
  });

  const { data: activeDownloads } = useQuery<ActiveDownloadSummary[]>({
    queryKey: ['active-downloads'],
    queryFn: async () => {
      const response = await fetch('/api/downloads/active', {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      return response.json() as Promise<ActiveDownloadSummary[]>;
    },
    refetchInterval: 5000
  });

  const handleDiscoverContent = async () => {
    await syncApi.discoverContent();
    refetch();
  };

  const handleRunSync = async () => {
    await syncApi.runSync();
    refetch();
  };

  const formatBytes = (bytes: number): string => {
    if (!bytes || bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <RefreshCw className="h-8 w-8 animate-spin text-primary-600" />
      </div>
    );
  }

  const quickActions = [
    {
      title: 'Search & Download',
      description: 'Search for content on Emby 1 and download to network drive',
      icon: Search,
      color: 'bg-blue-500',
      iconColor: 'text-blue-500',
      action: () => navigate('/content'),
      primary: true
    },
    {
      title: 'Missing Episode Finder',
      description: 'Find and download missing episodes for your series',
      icon: FileSearch,
      color: 'bg-red-500',
      iconColor: 'text-red-500',
      action: () => navigate('/missing-episodes'),
      badge: downloadStats?.failedJobs > 0 ? 'Check Failed' : null,
      highlight: true
    },
    {
      title: 'Download Manager',
      description: 'Monitor active downloads and view statistics',
      icon: Download,
      color: 'bg-green-500',
      iconColor: 'text-green-500',
      action: () => navigate('/downloads'),
      badge: activeDownloads?.length > 0 ? `${activeDownloads.length} active` : null
    },
    {
      title: 'Synced Content',
      description: 'View and manage synced content library',
      icon: Link2,
      color: 'bg-purple-500',
      iconColor: 'text-purple-500',
      action: () => navigate('/synced')
    }
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold text-gray-900">EmbyConnect Dashboard</h1>
          <p className="text-gray-600 mt-1">Download content from Emby Server 1 to Reality TV network drive</p>
        </div>
        <div className="flex gap-3">
          <button
            onClick={() => navigate('/missing-episodes')}
            className="btn flex items-center gap-2 bg-red-600 text-white hover:bg-red-700"
          >
            <FileSearch className="h-4 w-4" />
            Find Missing Episodes
          </button>
          <button
            onClick={handleDiscoverContent}
            className="btn btn-secondary flex items-center gap-2"
          >
            <Search className="h-4 w-4" />
            Discover Content
          </button>
          <button
            onClick={handleRunSync}
            className="btn btn-primary flex items-center gap-2"
          >
            <RefreshCw className="h-4 w-4" />
            Run Sync
          </button>
        </div>
      </div>

      {/* Statistics Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Downloads Statistics */}
        <div className="card bg-gradient-to-br from-blue-50 to-blue-100 border-blue-200">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-blue-900">Active Downloads</h3>
            <Download className="h-6 w-6 text-blue-600" />
          </div>
          <p className="text-2xl font-bold text-blue-900">{activeDownloads?.length || 0}</p>
          <p className="text-xs text-blue-700 mt-2">
            {downloadStats?.pendingJobs || 0} pending in queue
          </p>
        </div>

        <div className="card bg-gradient-to-br from-green-50 to-green-100 border-green-200">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-green-900">Completed</h3>
            <CheckCircle className="h-6 w-6 text-green-600" />
          </div>
          <p className="text-2xl font-bold text-green-900">{downloadStats?.completedJobs || 0}</p>
          <p className="text-xs text-green-700 mt-2">
            {downloadStats?.successRate?.toFixed(1) || 0}% success rate
          </p>
        </div>

        <div className="card bg-gradient-to-br from-purple-50 to-purple-100 border-purple-200">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-purple-900">Data Downloaded</h3>
            <HardDrive className="h-6 w-6 text-purple-600" />
          </div>
          <p className="text-2xl font-bold text-purple-900">
            {formatBytes(downloadStats?.totalBytesDownloaded || 0)}
          </p>
          <p className="text-xs text-purple-700 mt-2">
            Total from Emby Server 1
          </p>
        </div>

        <div className="card bg-gradient-to-br from-orange-50 to-orange-100 border-orange-200">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-orange-900">Failed Downloads</h3>
            <AlertCircle className="h-6 w-6 text-orange-600" />
          </div>
          <p className="text-2xl font-bold text-orange-900">{downloadStats?.failedJobs || 0}</p>
          <p className="text-xs text-orange-700 mt-2">
            {downloadStats?.failedJobs > 0 ? 'Retry from Downloads page' : 'All successful'}
          </p>
        </div>
      </div>

      {/* Quick Actions */}
      <div>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">Quick Actions</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {quickActions.map((action, index) => (
            <button
              key={index}
              onClick={action.action}
              className="card hover:shadow-lg transition-all duration-200 text-left group relative overflow-hidden"
            >
              {action.badge && (
                <span className="absolute top-2 right-2 px-2 py-1 text-xs font-semibold bg-red-500 text-white rounded-full">
                  {action.badge}
                </span>
              )}
              <div className={`absolute inset-0 ${action.color} opacity-0 group-hover:opacity-5 transition-opacity`} />
              <div className="flex items-start gap-3">
                <div className={`p-2 rounded-lg ${action.color} bg-opacity-10`}>
                  <action.icon className={`h-5 w-5 ${action.iconColor}`} />
                </div>
                <div className="flex-1">
                  <h3 className="font-semibold text-gray-900 flex items-center gap-2">
                    {action.title}
                    <ArrowRight className="h-4 w-4 opacity-0 group-hover:opacity-100 transform translate-x-0 group-hover:translate-x-1 transition-all" />
                  </h3>
                  <p className="text-sm text-gray-600 mt-1">{action.description}</p>
                </div>
              </div>
              {action.primary && (
                <div className="mt-3 pt-3 border-t border-gray-100">
                  <span className="text-xs font-semibold text-blue-600">RECOMMENDED</span>
                </div>
              )}
              {action.highlight && (
                <div className="mt-3 pt-3 border-t border-gray-100">
                  <span className="text-xs font-semibold text-red-600">NEW FEATURE</span>
                </div>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* System URLs */}
      <div className="card">
        <h3 className="text-lg font-semibold text-gray-900 mb-4">System URLs</h3>
        <div className="space-y-3">
          <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
            <div className="flex items-center gap-3">
              <Activity className="h-5 w-5 text-gray-600" />
              <div>
                <p className="font-medium text-gray-900">Main Dashboard</p>
                <p className="text-sm text-gray-600">https://emby.openweb.live/dashboard</p>
              </div>
            </div>
            <button
              onClick={() => window.open('https://emby.openweb.live/dashboard', '_blank')}
              className="px-3 py-1 text-sm bg-blue-500 text-white rounded hover:bg-blue-600"
            >
              Open
            </button>
          </div>

          <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
            <div className="flex items-center gap-3">
              <Search className="h-5 w-5 text-gray-600" />
              <div>
                <p className="font-medium text-gray-900">Search & Download</p>
                <p className="text-sm text-gray-600">https://emby.openweb.live/content</p>
              </div>
            </div>
            <button
              onClick={() => navigate('/content')}
              className="px-3 py-1 text-sm bg-blue-500 text-white rounded hover:bg-blue-600"
            >
              Go
            </button>
          </div>

          <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
            <div className="flex items-center gap-3">
              <Download className="h-5 w-5 text-gray-600" />
              <div>
                <p className="font-medium text-gray-900">Download Manager</p>
                <p className="text-sm text-gray-600">https://emby.openweb.live/downloads</p>
              </div>
            </div>
            <button
              onClick={() => navigate('/downloads')}
              className="px-3 py-1 text-sm bg-blue-500 text-white rounded hover:bg-blue-600"
            >
              Go
            </button>
          </div>

          <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
            <div className="flex items-center gap-3">
              <HardDrive className="h-5 w-5 text-gray-600" />
              <div>
                <p className="font-medium text-gray-900">Network Drive</p>
                <p className="text-sm text-gray-600">/mnt/emby-realitytv (Reality TV)</p>
              </div>
            </div>
            <span className="px-3 py-1 text-sm bg-green-100 text-green-700 rounded">
              Mounted
            </span>
          </div>
        </div>
      </div>

      {/* Active Downloads Preview */}
      {activeDownloads && activeDownloads.length > 0 && (
        <div className="card">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-semibold text-gray-900">Active Downloads</h3>
            <button
              onClick={() => navigate('/downloads')}
              className="text-sm text-blue-600 hover:text-blue-700 flex items-center gap-1"
            >
              View all
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
          <div className="space-y-2">
            {activeDownloads.slice(0, 3).map((job) => (
              <div key={job.id} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                <div className="flex items-center gap-3">
                  <Download className="h-4 w-4 text-blue-500 animate-pulse" />
                  <div>
                    <p className="font-medium text-sm text-gray-900">{job.item_name}</p>
                    <p className="text-xs text-gray-600">
                      {job.series_name && `${job.series_name} - `}
                      {job.progress?.toFixed(1)}% complete
                    </p>
                  </div>
                </div>
                <div className="text-xs text-gray-600">
                  {formatBytes(job.downloaded_bytes || 0)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Legacy Sync Status - Hidden if no data */}
      {status?.stats?.total > 0 && (
        <div className="card bg-gray-50 opacity-50">
          <h3 className="text-sm font-semibold text-gray-600 mb-2">Legacy Sync Status (Deprecated)</h3>
          <p className="text-xs text-gray-500">
            Old sync data: {status?.stats.total || 0} items discovered, {status?.stats.synced || 0} synced
          </p>
        </div>
      )}
    </div>
  );
};

export default DashboardPage;

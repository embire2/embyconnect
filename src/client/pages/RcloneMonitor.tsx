import React, { useState, useEffect } from 'react';
import { useAuthStore } from '../stores/auth';
import { 
  HardDrive, 
  RefreshCw, 
  Trash2, 
  AlertCircle, 
  CheckCircle,
  Cloud,
  Server,
  AlertTriangle,
  Download,
  Upload
} from 'lucide-react';

interface RcloneMountStatus {
  mountPoint: string;
  remoteName: string;
  remoteFolder: string;
  status: 'mounted' | 'error' | 'unmounted';
  mountType?: string;
  size?: string;
  used?: string;
  available?: string;
  usePercent?: number;
  processInfo?: {
    pid: string;
    cpu: string;
    memory: string;
    uptime: string;
  };
  transferStats?: {
    bytesTransferred: number;
    transferSpeed: string;
    checks: number;
    errors: number;
  };
  cacheStats?: {
    size: string;
    files: number;
    path: string;
  };
}

interface SystemDiskSpace {
  filesystem: string;
  size: string;
  used: string;
  available: string;
  usePercent: number;
  mountedOn: string;
}

interface RcloneStatus {
  mounts: RcloneMountStatus[];
  diskSpace: SystemDiskSpace[];
  version: string;
  timestamp: string;
}

export function RcloneMonitor() {
  const [status, setStatus] = useState<RcloneStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [message, setMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const token = useAuthStore((state) => state.token);

  const fetchStatus = async () => {
    try {
      const response = await fetch('/api/rclone/status', {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      
      if (response.ok) {
        const data = await response.json();
        setStatus(data);
      }
    } catch (error) {
      console.error('Failed to fetch rclone status:', error);
    }
  };

  useEffect(() => {
    fetchStatus();
    
    if (autoRefresh) {
      const interval = setInterval(fetchStatus, 10000); // Refresh every 10 seconds
      return () => clearInterval(interval);
    }
  }, [autoRefresh]);

  const cleanupCache = async (olderThanHours: number = 24) => {
    setLoading(true);
    setMessage(null);
    
    try {
      const response = await fetch('/api/rclone/cleanup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ olderThanHours })
      });
      
      if (response.ok) {
        const result = await response.json();
        setMessage({
          type: 'success',
          text: `Cleanup complete! Space saved: ${result.spaceSaved}, Files deleted: ${result.filesDeleted}`
        });
        fetchStatus();
      } else {
        setMessage({ type: 'error', text: 'Failed to cleanup cache' });
      }
    } catch (error) {
      setMessage({ type: 'error', text: 'Failed to cleanup cache' });
    } finally {
      setLoading(false);
    }
  };

  const remountDrive = async (mountPoint: string) => {
    setLoading(true);
    setMessage(null);
    
    try {
      const response = await fetch(`/api/rclone/remount${mountPoint}`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      
      if (response.ok) {
        setMessage({ type: 'success', text: `Drive remounted successfully` });
        fetchStatus();
      } else {
        setMessage({ type: 'error', text: 'Failed to remount drive' });
      }
    } catch (error) {
      setMessage({ type: 'error', text: 'Failed to remount drive' });
    } finally {
      setLoading(false);
    }
  };

  const getDiskSpaceColor = (percent: number) => {
    if (percent < 50) return 'bg-green-500';
    if (percent < 70) return 'bg-yellow-500';
    if (percent < 85) return 'bg-orange-500';
    return 'bg-red-500';
  };

  const getDiskSpaceWarning = (percent: number) => {
    if (percent >= 90) return { show: true, text: 'Critical: Disk space very low!', color: 'text-red-600' };
    if (percent >= 80) return { show: true, text: 'Warning: Disk space running low', color: 'text-orange-600' };
    return { show: false, text: '', color: '' };
  };

  return (
    <div className="p-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="mb-8">
        <div className="flex justify-between items-start">
          <div>
            <h1 className="text-3xl font-bold mb-2">Rclone Monitor</h1>
            <p className="text-gray-600">Monitor Google Drive mounts and system resources</p>
            {status && (
              <p className="text-sm text-gray-500 mt-1">Rclone version: {status.version}</p>
            )}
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
              onClick={() => fetchStatus()}
              className="px-4 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600 flex items-center gap-2"
            >
              <RefreshCw className="h-4 w-4" />
              Refresh Now
            </button>
            <button
              onClick={() => cleanupCache(24)}
              disabled={loading}
              className="px-4 py-2 bg-orange-500 text-white rounded-lg hover:bg-orange-600 flex items-center gap-2 disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" />
              Cleanup Cache (24h)
            </button>
          </div>
        </div>
      </div>

      {message && (
        <div className={`mb-6 p-4 rounded-lg flex items-start gap-3 ${
          message.type === 'success' ? 'bg-green-50 text-green-800' :
          message.type === 'error' ? 'bg-red-50 text-red-800' :
          'bg-blue-50 text-blue-800'
        }`}>
          {message.type === 'success' && <CheckCircle className="h-5 w-5 flex-shrink-0 mt-0.5" />}
          {message.type === 'error' && <AlertCircle className="h-5 w-5 flex-shrink-0 mt-0.5" />}
          {message.type === 'info' && <AlertCircle className="h-5 w-5 flex-shrink-0 mt-0.5" />}
          <span className="text-sm">{message.text}</span>
        </div>
      )}

      {/* System Disk Space */}
      {status?.diskSpace && (
        <div className="mb-8">
          <h2 className="text-xl font-semibold mb-4 flex items-center gap-2">
            <Server className="h-5 w-5" />
            System Disk Space
          </h2>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {status.diskSpace.map((disk) => {
              const warning = getDiskSpaceWarning(disk.usePercent);
              return (
                <div key={disk.mountedOn} className="bg-white dark:bg-gray-800 rounded-lg shadow p-4">
                  <div className="flex justify-between items-start mb-2">
                    <div>
                      <h3 className="font-medium">{disk.mountedOn}</h3>
                      <p className="text-sm text-gray-600">{disk.filesystem}</p>
                    </div>
                    <HardDrive className="h-5 w-5 text-gray-400" />
                  </div>
                  
                  <div className="mb-2">
                    <div className="flex justify-between text-sm mb-1">
                      <span>{disk.used} / {disk.size}</span>
                      <span className="font-medium">{disk.usePercent}%</span>
                    </div>
                    <div className="w-full bg-gray-200 rounded-full h-2">
                      <div
                        className={`h-2 rounded-full transition-all ${getDiskSpaceColor(disk.usePercent)}`}
                        style={{ width: `${disk.usePercent}%` }}
                      />
                    </div>
                    <div className="text-xs text-gray-500 mt-1">
                      {disk.available} available
                    </div>
                  </div>
                  
                  {warning.show && (
                    <div className={`flex items-center gap-1 text-sm ${warning.color}`}>
                      <AlertTriangle className="h-4 w-4" />
                      {warning.text}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Mounted Drives */}
      {status?.mounts && status.mounts.length > 0 && (
        <div className="mb-8">
          <h2 className="text-xl font-semibold mb-4 flex items-center gap-2">
            <Cloud className="h-5 w-5" />
            Cloud Storage Mounts
          </h2>
          <div className="space-y-4">
            {status.mounts.map((mount) => (
              <div key={mount.mountPoint} className="bg-white dark:bg-gray-800 rounded-lg shadow p-4">
                <div className="flex justify-between items-start mb-3">
                  <div>
                    <h3 className="font-medium text-lg">{mount.remoteName}</h3>
                    {mount.mountType && (
                      <span className="text-xs text-gray-500 bg-gray-100 dark:bg-gray-700 px-2 py-1 rounded">
                        {mount.mountType}
                      </span>
                    )}
                    <p className="text-sm text-gray-600 mt-1">Mount: {mount.mountPoint}</p>
                    <p className="text-xs text-gray-500">Folder: {mount.remoteFolder}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`px-2 py-1 rounded text-xs font-medium ${
                      mount.status === 'mounted' ? 'bg-green-100 text-green-800' :
                      mount.status === 'error' ? 'bg-red-100 text-red-800' :
                      'bg-gray-100 text-gray-800'
                    }`}>
                      {mount.status}
                    </span>
                    <button
                      onClick={() => remountDrive(mount.mountPoint)}
                      disabled={loading}
                      className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                      title="Remount drive"
                    >
                      <RefreshCw className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* Storage Info */}
                  {mount.size && (
                    <div className="bg-gray-50 dark:bg-gray-700 rounded p-3">
                      <p className="text-xs text-gray-500 mb-1">Storage</p>
                      <p className="text-sm font-medium">{mount.used} / {mount.size}</p>
                      <div className="w-full bg-gray-200 rounded-full h-1 mt-1">
                        <div
                          className={`h-1 rounded-full ${getDiskSpaceColor(mount.usePercent || 0)}`}
                          style={{ width: `${mount.usePercent || 0}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Process Info */}
                  {mount.processInfo && (
                    <div className="bg-gray-50 dark:bg-gray-700 rounded p-3">
                      <p className="text-xs text-gray-500 mb-1">Process</p>
                      <div className="text-xs space-y-1">
                        <div className="flex justify-between">
                          <span>PID:</span>
                          <span className="font-mono">{mount.processInfo.pid}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>CPU:</span>
                          <span className="font-mono">{mount.processInfo.cpu}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Memory:</span>
                          <span className="font-mono">{mount.processInfo.memory}</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Cache Info */}
                  {mount.cacheStats && (
                    <div className="bg-gray-50 dark:bg-gray-700 rounded p-3">
                      <p className="text-xs text-gray-500 mb-1">VFS Cache</p>
                      <div className="text-xs space-y-1">
                        <div className="flex justify-between">
                          <span>Size:</span>
                          <span className="font-mono">{mount.cacheStats.size}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Files:</span>
                          <span className="font-mono">{mount.cacheStats.files}</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Transfer Stats */}
                  {mount.transferStats && (
                    <div className="bg-gray-50 dark:bg-gray-700 rounded p-3 md:col-span-3">
                      <p className="text-xs text-gray-500 mb-1">Transfer Statistics</p>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
                        <div className="flex items-center gap-1">
                          <Upload className="h-3 w-3 text-green-600" />
                          <span>{mount.transferStats.transferSpeed}</span>
                        </div>
                        <div className="flex items-center gap-1">
                          <Download className="h-3 w-3 text-blue-600" />
                          <span>{mount.transferStats.bytesTransferred} bytes</span>
                        </div>
                        <div className="flex items-center gap-1">
                          <CheckCircle className="h-3 w-3 text-gray-600" />
                          <span>{mount.transferStats.checks} checks</span>
                        </div>
                        {mount.transferStats.errors > 0 && (
                          <div className="flex items-center gap-1 text-red-600">
                            <AlertCircle className="h-3 w-3" />
                            <span>{mount.transferStats.errors} errors</span>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* No mounts message */}
      {(!status?.mounts || status.mounts.length === 0) && (
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow p-12 text-center">
          <Cloud className="h-12 w-12 mx-auto mb-4 text-gray-300" />
          <p className="text-lg text-gray-600">No cloud storage mounts detected</p>
          <p className="text-sm text-gray-500 mt-2">Mount a Google Drive or Azure Blob Storage to see it here</p>
        </div>
      )}

      {/* Auto-cleanup recommendation */}
      {status?.diskSpace && status.diskSpace.find(d => d.mountedOn === '/' && d.usePercent > 80) && (
        <div className="mt-6 bg-orange-50 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-800 rounded-lg p-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-orange-600 flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-medium text-orange-900 dark:text-orange-100">Disk Space Running Low</p>
              <p className="text-sm text-orange-800 dark:text-orange-200 mt-1">
                Consider running cache cleanup to free up space. Old cache files from completed transfers can be safely removed.
              </p>
              <button
                onClick={() => cleanupCache(12)}
                className="mt-2 px-3 py-1 bg-orange-600 text-white rounded text-sm hover:bg-orange-700"
              >
                Cleanup Old Cache (12h+)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

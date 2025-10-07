import React, { useMemo, useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { driveApi } from '../lib/api';
import { Loader2, RefreshCw, HardDrive, AlertTriangle, Trash2, PlugZap, Terminal } from 'lucide-react';

interface DriveInfo {
  path: string;
  name: string;
  type: 'network' | 'gdrive' | 'local' | 'custom';
  totalSpace: number;
  freeSpace: number;
  usedSpace: number;
  percentUsed: number;
  isMounted: boolean;
  isWritable: boolean;
}

interface CustomDriveRecord {
  id: number;
  name: string;
  path: string;
  type: 'network' | 'gdrive' | 'local' | 'custom';
  created_at: string;
}

const typeLabels: Record<DriveInfo['type'], string> = {
  network: 'Network',
  gdrive: 'Google Drive',
  local: 'Local',
  custom: 'Custom'
};

const formatBytes = (bytes?: number): string => {
  if (!bytes || bytes <= 0) return '0 B';
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(2)} ${sizes[i]}`;
};

const resolveErrorMessage = (error: unknown, fallback: string): string => {
  if (isAxiosError(error)) {
    const payload = error.response?.data as { error?: string } | undefined;
    if (payload?.error) {
      return payload.error;
    }
  }
  if (error instanceof Error) {
    return error.message;
  }
  return fallback;
};

interface DeleteCustomDriveResponse {
  deactivatedMappings?: number;
}

interface MountCommandResponse {
  stderr?: string;
}

const AllDrivesPage: React.FC = () => {
  const [message, setMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [newDriveName, setNewDriveName] = useState('');
  const [newDrivePath, setNewDrivePath] = useState('');
  const [newDriveType, setNewDriveType] = useState<'network' | 'gdrive' | 'local' | 'custom'>('custom');
  const [mountCommand, setMountCommand] = useState('');

  const drivesQuery = useQuery<DriveInfo[]>({
    queryKey: ['drives', 'all'],
    queryFn: async () => {
      const data = await driveApi.getAll();
      console.info('[AllDrivesPage] Loaded drive snapshot', data);
      return data;
    },
    refetchOnWindowFocus: false
  });

  const customDrivesQuery = useQuery<CustomDriveRecord[]>({
    queryKey: ['drives', 'custom'],
    queryFn: async () => {
      const data = await driveApi.getCustom();
      console.info('[AllDrivesPage] Loaded custom drives', data);
      return data;
    },
    refetchOnWindowFocus: false
  });

  const unmountMutation = useMutation({
    mutationFn: async (drivePath: string) => {
      console.info('[AllDrivesPage] Unmount request', drivePath);
      return driveApi.unmount(drivePath);
    },
    onSuccess: () => {
      setMessage({ type: 'success', text: 'Drive unmounted successfully' });
      drivesQuery.refetch();
    },
    onError: (error: unknown) => {
      console.error('[AllDrivesPage] Unmount failed', error);
      setMessage({ type: 'error', text: resolveErrorMessage(error, 'Failed to unmount drive') });
    }
  });

  const addDriveMutation = useMutation({
    mutationFn: async () => {
      console.info('[AllDrivesPage] Registering custom drive', { newDriveName, newDrivePath, newDriveType });
      return driveApi.addCustom({ name: newDriveName.trim(), path: newDrivePath.trim(), type: newDriveType });
    },
    onSuccess: () => {
      setMessage({ type: 'success', text: 'Drive registered successfully' });
      setShowRegisterModal(false);
      setNewDriveName('');
      setNewDrivePath('');
      setNewDriveType('custom');
      drivesQuery.refetch();
      customDrivesQuery.refetch();
    },
    onError: (error: unknown) => {
      console.error('[AllDrivesPage] Register custom drive failed', error);
      setMessage({ type: 'error', text: resolveErrorMessage(error, 'Failed to register drive') });
    }
  });

  const deleteDriveMutation = useMutation({
    mutationFn: async ({ id, removeDirectory }: { id: number; removeDirectory: boolean }) => {
      console.info('[AllDrivesPage] Removing custom drive', { id, removeDirectory });
      return driveApi.deleteCustom(id, removeDirectory);
    },
    onSuccess: (data) => {
      const response = data as DeleteCustomDriveResponse | null;
      setMessage({
        type: 'success',
        text: `Drive removed.${response?.deactivatedMappings ? ` ${response.deactivatedMappings} mapping(s) disabled.` : ''}`.trim()
      });
      drivesQuery.refetch();
      customDrivesQuery.refetch();
    },
    onError: (error: unknown) => {
      console.error('[AllDrivesPage] Remove custom drive failed', error);
      setMessage({ type: 'error', text: resolveErrorMessage(error, 'Failed to remove drive') });
    }
  });

  const mountCommandMutation = useMutation({
    mutationFn: async (command: string) => {
      console.info('[AllDrivesPage] Executing mount command', command);
      return driveApi.runMountCommand(command);
    },
    onSuccess: (data) => {
      const response = data as MountCommandResponse | null;
      setMessage({
        type: 'success',
        text: `Mount command executed. ${response?.stderr ? response.stderr : 'No stderr output.'}`
      });
      drivesQuery.refetch();
    },
    onError: (error: unknown) => {
      console.error('[AllDrivesPage] Mount command failed', error);
      setMessage({ type: 'error', text: resolveErrorMessage(error, 'Failed to execute mount command') });
    }
  });

  const drives = drivesQuery.data || [];
  const customDrives = customDrivesQuery.data || [];

  const driveMap = useMemo(() => {
    const map = new Map<string, CustomDriveRecord>();
    customDrives.forEach((drive) => {
      map.set(drive.path, drive);
    });
    return map;
  }, [customDrives]);

  const handleRegister = () => {
    if (!newDriveName.trim() || !newDrivePath.trim()) {
      setMessage({ type: 'error', text: 'Drive name and mount path are required' });
      return;
    }
    addDriveMutation.mutate();
  };

  const handleDeleteCustomDrive = (drive: CustomDriveRecord) => {
    const removeDirectory = window.confirm('Also remove the mount directory from disk? This cannot be undone.');
    deleteDriveMutation.mutate({ id: drive.id, removeDirectory });
  };

  const loading = drivesQuery.isLoading || customDrivesQuery.isLoading;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">All Mounted Drives</h1>
          <p className="text-sm text-gray-600">Unified management for every drive EmbyConnect can access.</p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => {
              drivesQuery.refetch();
              customDrivesQuery.refetch();
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100"
          >
            <RefreshCw className="h-4 w-4" />
            Refresh
          </button>
          <button
            onClick={() => setShowRegisterModal(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-gray-900 px-3 py-2 text-sm font-medium text-white hover:bg-black"
          >
            <HardDrive className="h-4 w-4" />
            Register Drive
          </button>
        </div>
      </div>

      {message && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm ${
            message.type === 'success'
              ? 'border-green-200 bg-green-50 text-green-800'
              : message.type === 'error'
                ? 'border-red-200 bg-red-50 text-red-800'
                : 'border-blue-200 bg-blue-50 text-blue-800'
          }`}
        >
          {message.text}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <div className="rounded-lg border border-gray-200 bg-white shadow">
            <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
              <h2 className="text-sm font-semibold text-gray-900">Drive Status</h2>
              {loading && <Loader2 className="h-4 w-4 animate-spin text-primary-600" />}
            </div>
            <div className="divide-y divide-gray-100">
              {drives.length === 0 && !loading ? (
                <div className="p-6 text-sm text-gray-500">No drives detected.</div>
              ) : (
                drives.map((drive) => {
                  const custom = driveMap.get(drive.path);
                  const saturation = drive.percentUsed ?? 0;
                  const colorClass = saturation > 90 ? 'bg-red-500' : saturation > 75 ? 'bg-yellow-500' : 'bg-green-500';

                  return (
                    <div key={drive.path} className="px-4 py-3">
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div>
                          <div className="flex items-center gap-2">
                            <HardDrive className={`h-5 w-5 ${drive.isMounted ? 'text-primary-600' : 'text-gray-400'}`} />
                            <div>
                              <div className="text-sm font-semibold text-gray-900">{drive.name}</div>
                              <div className="text-xs text-gray-500">{drive.path}</div>
                            </div>
                          </div>
                          <div className="mt-2 text-xs text-gray-500">
                            Type: {typeLabels[drive.type]} · Status:{' '}
                            <span className={drive.isMounted ? 'text-green-600' : 'text-red-600'}>
                              {drive.isMounted ? 'Mounted' : 'Not Mounted'}
                            </span>
                            {' · '}Writable:{' '}
                            <span className={drive.isWritable ? 'text-green-600' : 'text-orange-600'}>
                              {drive.isWritable ? 'Yes' : 'No'}
                            </span>
                            {custom && <span className="ml-2 rounded bg-gray-100 px-2 py-0.5 text-gray-600">Registered</span>}
                          </div>
                        </div>

                        <div className="text-right text-xs text-gray-600">
                          <div>{formatBytes(drive.freeSpace)} free of {formatBytes(drive.totalSpace)}</div>
                          <div className="mt-2 w-40 rounded-full bg-gray-200">
                            <div className={`h-2 rounded-full ${colorClass}`} style={{ width: `${saturation}%` }} />
                          </div>
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <button
                          onClick={() => unmountMutation.mutate(drive.path)}
                          disabled={unmountMutation.isPending}
                          className="inline-flex items-center gap-2 rounded border border-gray-300 px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-100"
                        >
                          <PlugZap className="h-3 w-3" />
                          Unmount
                        </button>
                        {custom && (
                          <button
                            onClick={() => handleDeleteCustomDrive(custom)}
                            className="inline-flex items-center gap-2 rounded border border-red-200 px-3 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                          >
                            <Trash2 className="h-3 w-3" />
                            Remove Entry
                          </button>
                        )}
                        {(!drive.isMounted || !drive.isWritable) && (
                          <div className="inline-flex items-center gap-1 rounded bg-yellow-100 px-2 py-0.5 text-[11px] text-yellow-700">
                            <AlertTriangle className="h-3 w-3" />
                            Attention required
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        <div className="space-y-6">
          <div className="rounded-lg border border-gray-200 bg-white p-4 shadow">
            <h3 className="text-sm font-semibold text-gray-900">Quick Mount Command</h3>
            <p className="mt-2 text-xs text-gray-500">
              Paste a full mount command (e.g. rclone mount ...) to run it immediately. Output and errors are logged and surfaced here.
            </p>
            <textarea
              value={mountCommand}
              onChange={(e) => setMountCommand(e.target.value)}
              className="mt-3 w-full rounded border border-gray-300 p-2 text-xs font-mono"
              rows={5}
              placeholder="rclone mount remote:path /mnt/my-drive --daemon ..."
            />
            <button
              onClick={() => mountCommand && mountCommandMutation.mutate(mountCommand)}
              disabled={!mountCommand || mountCommandMutation.isPending}
              className="mt-3 inline-flex items-center gap-2 rounded bg-primary-600 px-3 py-2 text-xs font-medium text-white hover:bg-primary-700 disabled:opacity-50"
            >
              <Terminal className="h-3 w-3" />
              Execute Command
            </button>
          </div>

          <div className="rounded-lg border border-gray-200 bg-white p-4 shadow">
            <h3 className="text-sm font-semibold text-gray-900">Registered Drives</h3>
            <p className="mt-2 text-xs text-gray-500">
              These entries persist even when the mount is offline. Remove an entry to disable dependent library mappings.
            </p>
            <div className="mt-3 space-y-3">
              {customDrives.length === 0 ? (
                <div className="text-xs text-gray-500">No custom drives registered.</div>
              ) : (
                customDrives.map((drive) => (
                  <div key={drive.id} className="rounded border border-gray-200 p-3">
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="text-sm font-medium text-gray-900">{drive.name}</div>
                        <div className="text-xs text-gray-500">{drive.path}</div>
                        <div className="mt-1 text-[11px] uppercase text-gray-400">Type: {typeLabels[drive.type]}</div>
                      </div>
                      <button
                        onClick={() => handleDeleteCustomDrive(drive)}
                        className="text-red-500 hover:text-red-600"
                        title="Remove drive"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {showRegisterModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-6 shadow-xl">
            <h3 className="text-lg font-semibold text-gray-900">Register Drive</h3>
            <p className="mt-1 text-sm text-gray-600">
              Add a mount point so EmbyConnect can track it even when it is offline.
            </p>

            <div className="mt-4 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700">Display Name</label>
                <input
                  type="text"
                  value={newDriveName}
                  onChange={(e) => setNewDriveName(e.target.value)}
                  className="mt-1 w-full rounded border border-gray-300 px-3 py-2"
                  placeholder="e.g. Azure CDN Storage"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700">Mount Path</label>
                <input
                  type="text"
                  value={newDrivePath}
                  onChange={(e) => setNewDrivePath(e.target.value)}
                  className="mt-1 w-full rounded border border-gray-300 px-3 py-2 font-mono"
                  placeholder="/mnt/azure-cdn"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700">Drive Type</label>
                <select
                  value={newDriveType}
                  onChange={(e) => setNewDriveType(e.target.value as typeof newDriveType)}
                  className="mt-1 w-full rounded border border-gray-300 px-3 py-2"
                >
                  <option value="custom">Custom / Other</option>
                  <option value="network">Network</option>
                  <option value="gdrive">Google Drive</option>
                  <option value="local">Local</option>
                </select>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-3">
              <button
                onClick={() => {
                  setShowRegisterModal(false);
                  setNewDriveName('');
                  setNewDrivePath('');
                  setNewDriveType('custom');
                }}
                className="rounded border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-100"
              >
                Cancel
              </button>
              <button
                onClick={handleRegister}
                disabled={addDriveMutation.isPending}
                className="rounded bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-50"
              >
                Register
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AllDrivesPage;

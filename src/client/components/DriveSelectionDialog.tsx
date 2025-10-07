import React, { useState, useEffect } from 'react';
import { X, HardDrive, CheckCircle, AlertCircle } from 'lucide-react';

interface Drive {
  path: string;
  name: string;
  type: string;
  available: boolean;
  freeSpace?: number;
  totalSpace?: number;
}

interface DriveSelectionDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (drivePath: string) => void;
  itemCount: number;
  itemType: string;
  defaultDrivePath?: string | null;
}

const DriveSelectionDialog: React.FC<DriveSelectionDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  itemCount,
  itemType,
  defaultDrivePath
}) => {
  const [drives, setDrives] = useState<Drive[]>([]);
  const [selectedDrive, setSelectedDrive] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>('');

  useEffect(() => {
    if (isOpen) {
      fetchDrives(defaultDrivePath);
    } else {
      setDrives([]);
      setSelectedDrive('');
      setError('');
    }
  }, [isOpen, defaultDrivePath]);

  const fetchDrives = async (preferredDrive?: string | null) => {
    try {
      setLoading(true);
      setError('');

      const response = await fetch('/api/drives/available', {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });

      if (!response.ok) {
        throw new Error('Failed to fetch drives');
      }

      const data = await response.json();
      setDrives(data);

      let initialDrive = '';

      if (preferredDrive) {
        const preferred = data.find((d: Drive) => d.path === preferredDrive);
        if (preferred) {
          initialDrive = preferred.path;
        }
      }

      if (!initialDrive) {
        const firstAvailable = data.find((d: Drive) => d.available);
        if (firstAvailable) {
          initialDrive = firstAvailable.path;
        }
      }

      setSelectedDrive(initialDrive);
    } catch (err) {
      console.error('Failed to fetch drives:', err);
      setError('Failed to load available drives');
    } finally {
      setLoading(false);
    }
  };

  const formatBytes = (bytes?: number): string => {
    if (!bytes || bytes === 0) return 'Unknown';
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return `${(bytes / Math.pow(1024, i)).toFixed(2)} ${sizes[i]}`;
  };

  const selectedDriveDetails = drives.find((drive) => drive.path === selectedDrive);
  const preferredDriveUnavailable = Boolean(
    defaultDrivePath &&
    drives.length > 0 &&
    !drives.some((drive) => drive.path === defaultDrivePath && drive.available)
  );

  const handleConfirm = () => {
    if (selectedDrive) {
      onConfirm(selectedDrive);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg shadow-xl w-full max-w-2xl mx-4">
        <div className="flex items-center justify-between p-6 border-b">
          <h2 className="text-xl font-semibold text-gray-900">
            Select Download Location
          </h2>
          <button
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-gray-100 transition-colors"
          >
            <X className="h-5 w-5 text-gray-500" />
          </button>
        </div>

        <div className="p-6">
          <p className="text-sm text-gray-600 mb-4">
            Select where to download {itemCount} {itemType}. Series will be organized in folders:
            <span className="font-mono text-xs ml-2">{'{Series Name}/Season {N}/'}</span>
          </p>

          {defaultDrivePath && preferredDriveUnavailable && (
            <div className="mb-3 flex items-start gap-2 rounded-md border border-yellow-200 bg-yellow-50 p-3 text-xs text-yellow-700">
              <AlertCircle className="h-4 w-4 mt-0.5" />
              <span>
                Preferred drive <span className="font-mono">{defaultDrivePath}</span> is not currently mounted. Choose an available drive or mount it before continuing.
              </span>
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-12">
              <div className="animate-spin h-8 w-8 border-b-2 border-blue-600"></div>
            </div>
          ) : error ? (
            <div className="flex items-center justify-center py-12 text-red-600">
              <AlertCircle className="h-5 w-5 mr-2" />
              {error}
            </div>
          ) : drives.length === 0 ? (
            <div className="text-center py-12 text-gray-500">
              No drives available for download
            </div>
          ) : (
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {drives.map((drive) => (
                <div
                  key={drive.path}
                  onClick={() => drive.available && setSelectedDrive(drive.path)}
                  className={`
                    border rounded-lg p-4 cursor-pointer transition-all
                    ${!drive.available
                      ? 'bg-gray-50 border-gray-200 opacity-50 cursor-not-allowed'
                      : selectedDrive === drive.path
                        ? 'bg-blue-50 border-blue-500'
                        : 'bg-white border-gray-200 hover:border-gray-300'
                    }
                  `}
                >
                  <div className="flex items-start justify-between">
                    <div className="flex items-start gap-3">
                      <HardDrive className={`h-5 w-5 mt-0.5 ${
                        drive.available ? 'text-gray-600' : 'text-gray-400'
                      }`} />
                      <div>
                        <div className="font-medium text-gray-900">
                          {drive.name}
                        </div>
                        <div className="text-sm text-gray-500 mt-1">
                          {drive.path}
                        </div>
                        {drive.freeSpace !== undefined && (
                          <div className="text-xs text-gray-500 mt-2">
                            Free: {formatBytes(drive.freeSpace)} / Total: {formatBytes(drive.totalSpace)}
                          </div>
                        )}
                        <div className="text-xs text-gray-400 mt-1">
                          Type: {drive.type}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {drive.available ? (
                        <CheckCircle className="h-4 w-4 text-green-500" />
                      ) : (
                        <AlertCircle className="h-4 w-4 text-gray-400" />
                      )}
                      {selectedDrive === drive.path && (
                        <div className="w-4 h-4 rounded-full bg-blue-500"></div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 p-6 border-t bg-gray-50">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleConfirm}
            disabled={!selectedDrive || loading || !selectedDriveDetails?.available}
            className={`
              px-4 py-2 text-sm font-medium text-white rounded-lg transition-colors
              ${!selectedDrive || loading || !selectedDriveDetails?.available
                ? 'bg-gray-400 cursor-not-allowed'
                : 'bg-blue-600 hover:bg-blue-700'
              }
            `}
          >
            Start Download
          </button>
        </div>
      </div>
    </div>
  );
};

export default DriveSelectionDialog;

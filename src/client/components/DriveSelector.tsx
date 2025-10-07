import React, { useEffect, useState } from 'react';
import { HardDrive, AlertCircle, Check, X } from 'lucide-react';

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

interface DriveSelectorProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (drivePath: string) => void;
  seriesName?: string;
}

const DriveSelector: React.FC<DriveSelectorProps> = ({
  isOpen,
  onClose,
  onSelect,
  seriesName
}) => {
  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedDrive, setSelectedDrive] = useState<string>('');
  const [existingDrive, setExistingDrive] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      loadDrives();
      if (seriesName) {
        checkExistingShow(seriesName);
      }
    }
  }, [isOpen, seriesName]);

  const loadDrives = async () => {
    try {
      setLoading(true);
      const response = await fetch('/api/drives', {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      const data = await response.json();
      setDrives(data);
      
      // Auto-select first writable drive
      const firstWritable = data.find((d: DriveInfo) => d.isMounted && d.isWritable);
      if (firstWritable) {
        setSelectedDrive(firstWritable.path);
      }
    } catch (error) {
      console.error('Failed to load drives:', error);
    } finally {
      setLoading(false);
    }
  };

  const checkExistingShow = async (showName: string) => {
    try {
      const response = await fetch(`/api/drives/check-show/${encodeURIComponent(showName)}`, {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      const data = await response.json();
      if (data.exists && data.drive) {
        setExistingDrive(data.drive);
        setSelectedDrive(data.drive);
      }
    } catch (error) {
      console.error('Failed to check existing show:', error);
    }
  };

  const formatBytes = (bytes: number): string => {
    if (!bytes || bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const handleConfirm = () => {
    if (selectedDrive) {
      onSelect(selectedDrive);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 z-50 overflow-y-auto">
      <div className="min-h-screen px-4 py-8 flex items-start justify-center">
        <div className="bg-white rounded-lg shadow-xl max-w-2xl w-full mt-8">
          <div className="p-6 border-b">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-semibold">Select Download Drive</h2>
              <button
                onClick={onClose}
                className="text-gray-500 hover:text-gray-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {seriesName && (
              <p className="text-sm text-gray-600 mt-2">
                Downloading: <span className="font-medium">{seriesName}</span>
              </p>
            )}
            {existingDrive && (
              <div className="mt-2 p-2 bg-blue-50 border border-blue-200 rounded-lg flex items-center gap-2">
                <Check className="h-4 w-4 text-blue-600" />
                <span className="text-sm text-blue-800">
                  This show already exists on {drives.find(d => d.path === existingDrive)?.name}
                </span>
              </div>
            )}
          </div>

          <div className="p-6">
            {loading ? (
              <div className="text-center py-8">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto"></div>
                <p className="text-sm text-gray-600 mt-2">Loading drives...</p>
              </div>
            ) : drives.length === 0 ? (
              <div className="text-center py-8">
                <AlertCircle className="h-12 w-12 text-gray-400 mx-auto mb-2" />
                <p className="text-gray-600">No drives available</p>
              </div>
            ) : (
              <div className="space-y-3">
                {drives.map((drive) => {
                  const isAvailable = drive.isMounted && drive.isWritable;
                  const isSelected = selectedDrive === drive.path;
                  
                  return (
                    <div
                      key={drive.path}
                      className={`border rounded-lg p-4 cursor-pointer transition-all ${
                        !isAvailable 
                          ? 'opacity-50 cursor-not-allowed bg-gray-50' 
                          : isSelected 
                          ? 'border-blue-500 bg-blue-50' 
                          : 'hover:border-gray-300'
                      }`}
                      onClick={() => isAvailable && setSelectedDrive(drive.path)}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <HardDrive className={`h-5 w-5 ${
                            drive.type === 'gdrive' ? 'text-yellow-500' : 
                            drive.type === 'network' ? 'text-blue-500' : 
                            'text-gray-500'
                          }`} />
                          <div>
                            <h3 className="font-medium">{drive.name}</h3>
                            <p className="text-sm text-gray-600">{drive.path}</p>
                          </div>
                        </div>
                        {isSelected && (
                          <Check className="h-5 w-5 text-blue-600" />
                        )}
                      </div>

                      {!drive.isMounted ? (
                        <div className="mt-2 text-sm text-red-600">
                          Drive not mounted
                        </div>
                      ) : !drive.isWritable ? (
                        <div className="mt-2 text-sm text-orange-600">
                          Drive is read-only
                        </div>
                      ) : (
                        <div className="mt-3">
                          <div className="flex justify-between text-sm text-gray-600 mb-1">
                            <span>Storage</span>
                            <span>{formatBytes(drive.freeSpace)} free of {formatBytes(drive.totalSpace)}</span>
                          </div>
                          <div className="bg-gray-200 rounded-full h-2">
                            <div 
                              className={`h-2 rounded-full ${
                                drive.percentUsed > 90 ? 'bg-red-500' :
                                drive.percentUsed > 75 ? 'bg-yellow-500' :
                                'bg-green-500'
                              }`}
                              style={{ width: `${drive.percentUsed}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {drive.path === existingDrive && (
                        <div className="mt-2 text-sm text-blue-600 font-medium">
                          ✓ Show already exists here
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="text-sm text-gray-500 mt-4">
              <p>• Files will be saved to: {selectedDrive}/{seriesName || 'Content'}/</p>
              <p>• Existing episodes in the same series will use the same location</p>
            </div>
          </div>

          <div className="p-6 border-t bg-gray-50">
            <div className="flex justify-end gap-3">
              <button
                onClick={onClose}
                className="px-4 py-2 text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirm}
                disabled={!selectedDrive}
                className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Download to Selected Drive
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default DriveSelector;

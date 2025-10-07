import React, { useState, useEffect } from 'react';
import { useAuthStore } from '../stores/auth';
import { 
  HardDrive, 
  Film, 
  Music, 
  Image, 
  Tv, 
  Plus, 
  Trash2, 
  ToggleLeft, 
  ToggleRight,
  AlertCircle,
  CheckCircle,
  Loader,
  Zap,
  FolderOpen,
  Server
} from 'lucide-react';

interface Library {
  id: string;
  name: string;
  type: string;
  itemCount: number;
}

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

interface LibraryDriveMapping {
  id?: number;
  libraryId: string;
  libraryName: string;
  libraryType: string;
  drivePath: string;
  driveName?: string;
  destinationPath?: string;
  relativePath?: string;
  priority: number;
  isActive: boolean;
}

interface DriveStats {
  drivePath: string;
  driveName: string;
  assignedLibraries: string[];
  totalSpace: number;
  freeSpace: number;
  usedSpace: number;
  percentUsed: number;
}

interface DirectoryEntry {
  name: string;
  relativePath: string;
  hasSubdirectories: boolean;
}

interface BreadcrumbEntry {
  name: string;
  relativePath: string;
}

interface DirectoryListing {
  basePath: string;
  currentPath: string;
  relativePath: string;
  directories: DirectoryEntry[];
  breadcrumbs: BreadcrumbEntry[];
}

interface CustomDriveRecord {
  id: number;
  name: string;
  path: string;
  type: 'network' | 'gdrive' | 'local' | 'custom';
  created_at: string;
}

export function LibraryDriveMappingPage() {
  const [libraries, setLibraries] = useState<Library[]>([]);
  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [mappings, setMappings] = useState<LibraryDriveMapping[]>([]);
  const [driveStats, setDriveStats] = useState<DriveStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [showAddMapping, setShowAddMapping] = useState(false);
  const [selectedLibrary, setSelectedLibrary] = useState('');
  const [selectedDrive, setSelectedDrive] = useState('');
  const [selectedFolder, setSelectedFolder] = useState<string>('');
  const [selectedFolderDisplay, setSelectedFolderDisplay] = useState<string>('');
  const [isFolderBrowserOpen, setIsFolderBrowserOpen] = useState(false);
  const [folderListing, setFolderListing] = useState<DirectoryListing | null>(null);
  const [folderLoading, setFolderLoading] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [customDrives, setCustomDrives] = useState<CustomDriveRecord[]>([]);
  const [showAddDrive, setShowAddDrive] = useState(false);
  const [newDriveName, setNewDriveName] = useState('');
  const [newDrivePath, setNewDrivePath] = useState('');
  const [newDriveType, setNewDriveType] = useState<'network' | 'gdrive' | 'local' | 'custom'>('custom');
  const [addingDrive, setAddingDrive] = useState(false);
  const token = useAuthStore((state) => state.token);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    setLoading(true);
    try {
      await Promise.all([
        loadLibraries(),
        loadDrives(),
        loadMappings(),
        loadDriveStats(),
        loadCustomDrives()
      ]);
    } catch (error) {
      console.error('Failed to load data:', error);
      setMessage({ type: 'error', text: 'Failed to load data' });
    } finally {
      setLoading(false);
    }
  };

  const loadLibraries = async () => {
    try {
      const response = await fetch('/api/library-drive/libraries', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        const data = await response.json();
        setLibraries(data);
      }
    } catch (error) {
      console.error('Failed to load libraries:', error);
    }
  };

  const loadDrives = async () => {
    try {
      const response = await fetch('/api/drives', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        const data = await response.json();
        setDrives(data.filter((d: DriveInfo) => d.isMounted && d.isWritable));
      }
    } catch (error) {
      console.error('Failed to load drives:', error);
    }
  };

  const loadMappings = async () => {
    try {
      const response = await fetch('/api/library-drive/mappings', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        const data = await response.json();
        setMappings(data);
      }
    } catch (error) {
      console.error('Failed to load mappings:', error);
    }
  };

  const loadDriveStats = async () => {
    try {
      const response = await fetch('/api/library-drive/statistics', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        const data = await response.json();
        setDriveStats(data);
      }
    } catch (error) {
      console.error('Failed to load drive stats:', error);
    }
  };

  const loadCustomDrives = async () => {
    try {
      const response = await fetch('/api/drives/custom', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        const data = await response.json();
        setCustomDrives(data);
      }
    } catch (error) {
      console.error('Failed to load custom drives:', error);
    }
  };

  const createMapping = async () => {
    if (!selectedLibrary || !selectedDrive) {
      setMessage({ type: 'error', text: 'Please select both a library and a drive' });
      return;
    }

    const library = libraries.find(l => l.id === selectedLibrary);
    const drive = drives.find(d => d.path === selectedDrive);

    if (!library || !drive) return;

    try {
      const response = await fetch('/api/library-drive/mapping', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          libraryId: library.id,
          libraryName: library.name,
          libraryType: library.type,
          drivePath: drive.path,
          driveName: drive.name,
          relativePath: selectedFolder,
          priority: 0,
          isActive: true
        })
      });

      if (response.ok) {
        setMessage({ type: 'success', text: `Mapped ${library.name} to ${drive.name}` });
        setShowAddMapping(false);
        setSelectedLibrary('');
        setSelectedDrive('');
        setSelectedFolder('');
        setSelectedFolderDisplay('');
        loadData();
      } else {
        setMessage({ type: 'error', text: 'Failed to create mapping' });
      }
    } catch (error) {
      setMessage({ type: 'error', text: 'Failed to create mapping' });
    }
  };

  const openFolderBrowser = async () => {
    if (!selectedDrive) {
      setMessage({ type: 'error', text: 'Select a drive first to choose a destination folder' });
      return;
    }

    setIsFolderBrowserOpen(true);
    await fetchFolderListing('');
  };

  const fetchFolderListing = async (relativePath: string) => {
    if (!selectedDrive) return;
    setFolderLoading(true);
    setFolderError(null);

    try {
      const params = new URLSearchParams({
        drivePath: selectedDrive,
        relativePath
      });

      const response = await fetch(`/api/library-drive/browse?${params.toString()}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (!response.ok) {
        throw new Error('Failed to browse folders');
      }

      const data = await response.json();
      setFolderListing(data);
    } catch (error: any) {
      console.error('Failed to browse folders:', error);
      setFolderError(error.message || 'Failed to load folders');
    } finally {
      setFolderLoading(false);
    }
  };

  const handleSelectCurrentFolder = () => {
    if (!folderListing) return;
    setSelectedFolder(folderListing.relativePath || '');
    setSelectedFolderDisplay(folderListing.relativePath ? `/${folderListing.relativePath}` : '/');
    setIsFolderBrowserOpen(false);
  };

  const handleSelectSpecificFolder = (relativePath: string) => {
    setSelectedFolder(relativePath);
    setSelectedFolderDisplay(relativePath ? `/${relativePath}` : '/');
    setIsFolderBrowserOpen(false);
  };

  const handleNavigateToFolder = (relativePath: string) => {
    fetchFolderListing(relativePath);
  };

  const resetDriveForm = () => {
    setNewDriveName('');
    setNewDrivePath('');
    setNewDriveType('custom');
    setAddingDrive(false);
  };

  const submitNewDrive = async () => {
    if (!newDriveName.trim() || !newDrivePath.trim()) {
      setMessage({ type: 'error', text: 'Drive name and path are required' });
      return;
    }

    setAddingDrive(true);
    try {
      const response = await fetch('/api/drives/custom', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          name: newDriveName.trim(),
          path: newDrivePath.trim(),
          type: newDriveType
        })
      });

      if (response.ok) {
        setMessage({ type: 'success', text: `Drive "${newDriveName.trim()}" added` });
        setShowAddDrive(false);
        resetDriveForm();
        await Promise.all([loadDrives(), loadCustomDrives(), loadDriveStats()]);
      } else {
        const error = await response.json().catch(() => ({}));
        setMessage({ type: 'error', text: error.error || 'Failed to add drive' });
      }
    } catch (error) {
      console.error('Failed to add drive:', error);
      setMessage({ type: 'error', text: 'Failed to add drive' });
    } finally {
      setAddingDrive(false);
    }
  };

  const deleteCustomDrive = async (drive: CustomDriveRecord) => {
    if (!confirm(`Remove drive "${drive.name}" from EmbyConnect? Mappings will be disabled but the mount stays intact.`)) {
      return;
    }

    try {
      const response = await fetch(`/api/drives/custom/${drive.id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (response.ok) {
        const data = await response.json();
        const disabledNotice = data.deactivatedMappings
          ? ` Disabled ${data.deactivatedMappings} mapping(s).`
          : '';
        setMessage({ type: 'success', text: `Drive removed.${disabledNotice}`.trim() });
        await Promise.all([loadDrives(), loadCustomDrives(), loadMappings(), loadDriveStats()]);
      } else {
        const error = await response.json().catch(() => ({}));
        setMessage({ type: 'error', text: error.error || 'Failed to remove drive' });
      }
    } catch (error) {
      console.error('Failed to remove drive:', error);
      setMessage({ type: 'error', text: 'Failed to remove drive' });
    }
  };

  const toggleMapping = async (id: number) => {
    try {
      const response = await fetch(`/api/library-drive/mapping/${id}/toggle`, {
        method: 'PUT',
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (response.ok) {
        loadData();
        setMessage({ type: 'success', text: 'Mapping status updated' });
      }
    } catch (error) {
      setMessage({ type: 'error', text: 'Failed to toggle mapping' });
    }
  };

  const deleteMapping = async (id: number) => {
    if (!confirm('Are you sure you want to delete this mapping?')) return;

    try {
      const response = await fetch(`/api/library-drive/mapping/${id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (response.ok) {
        loadData();
        setMessage({ type: 'success', text: 'Mapping deleted' });
      }
    } catch (error) {
      setMessage({ type: 'error', text: 'Failed to delete mapping' });
    }
  };

  const autoAssign = async () => {
    if (!confirm('This will automatically assign all libraries to drives based on available space and naming. Continue?')) return;

    setLoading(true);
    try {
      const response = await fetch('/api/library-drive/auto-assign', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (response.ok) {
        const data = await response.json();
        setMessage({ type: 'success', text: `Auto-assigned ${data.mappings.length} libraries to drives` });
        loadData();
      } else {
        setMessage({ type: 'error', text: 'Failed to auto-assign libraries' });
      }
    } catch (error) {
      setMessage({ type: 'error', text: 'Failed to auto-assign libraries' });
    } finally {
      setLoading(false);
    }
  };

  const getLibraryIcon = (type: string) => {
    const lowerType = type?.toLowerCase() || '';
    if (lowerType.includes('movie')) return <Film className="w-5 h-5" />;
    if (lowerType.includes('tvshow') || lowerType.includes('series')) return <Tv className="w-5 h-5" />;
    if (lowerType.includes('music')) return <Music className="w-5 h-5" />;
    if (lowerType.includes('photo') || lowerType.includes('image')) return <Image className="w-5 h-5" />;
    return <FolderOpen className="w-5 h-5" />;
  };

  const getDriveIcon = (type: string) => {
    return <HardDrive className={`w-5 h-5 ${
      type === 'gdrive' ? 'text-yellow-500' : 
      type === 'network' ? 'text-blue-500' : 
      'text-gray-500'
    }`} />;
  };

  const formatBytes = (bytes: number): string => {
    if (!bytes || bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  if (loading && libraries.length === 0) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="text-center">
          <Loader className="w-8 h-8 animate-spin mx-auto mb-4" />
          <p>Loading library and drive information...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <div className="flex items-center justify-between mb-8">
        <h1 className="text-3xl font-bold">Library-Drive Associations</h1>
        <div className="flex gap-3">
          <button
            onClick={autoAssign}
            className="px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 transition-colors flex items-center gap-2"
            disabled={loading}
          >
            <Zap className="w-4 h-4" />
            Auto-Assign
          </button>
          <button
            onClick={() => setShowAddMapping(true)}
            className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            Add Mapping
          </button>
          <button
            onClick={() => setShowAddDrive(true)}
            className="px-4 py-2 bg-gray-800 text-white rounded-lg hover:bg-gray-900 transition-colors flex items-center gap-2"
          >
            <Server className="w-4 h-4" />
            Register Drive
          </button>
        </div>
      </div>

      {/* Information Banner */}
      <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg p-4 mb-6">
        <div className="flex items-start">
          <AlertCircle className="w-5 h-5 text-blue-600 dark:text-blue-400 mt-0.5 mr-3 flex-shrink-0" />
          <div className="text-sm text-blue-900 dark:text-blue-100">
            <p className="font-semibold mb-1">How Library-Drive Associations Work</p>
            <ul className="list-disc list-inside space-y-1 text-xs opacity-90">
              <li>Associate each Emby 2 library with one or more drives</li>
              <li>When downloading content, it automatically goes to the associated drive</li>
              <li>Set priorities for fallback drives when primary is full</li>
              <li>Content types (Movies, TV Shows, etc.) are matched to appropriate drives</li>
            </ul>
          </div>
        </div>
      </div>

      {/* Drive Statistics */}
      <div className="mb-8">
        <h2 className="text-xl font-semibold mb-4">Drive Overview</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {driveStats.map((stat) => (
            <div key={stat.drivePath} className="bg-white dark:bg-gray-800 rounded-lg p-4 shadow">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  {getDriveIcon(stat.drivePath.includes('gdrive') ? 'gdrive' : 'network')}
                  <h3 className="font-medium">{stat.driveName}</h3>
                </div>
              </div>
              
              <div className="space-y-2">
                <div>
                  <div className="flex justify-between text-sm text-gray-600 dark:text-gray-400">
                    <span>Storage</span>
                    <span>{formatBytes(stat.freeSpace)} free</span>
                  </div>
                  <div className="bg-gray-200 dark:bg-gray-700 rounded-full h-2 mt-1">
                    <div 
                      className={`h-2 rounded-full ${
                        stat.percentUsed > 90 ? 'bg-red-500' :
                        stat.percentUsed > 75 ? 'bg-yellow-500' :
                        'bg-green-500'
                      }`}
                      style={{ width: `${stat.percentUsed}%` }}
                    />
                  </div>
                </div>
                
                {stat.assignedLibraries.length > 0 ? (
                  <div>
                    <p className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">Assigned Libraries:</p>
                    <div className="flex flex-wrap gap-1">
                      {stat.assignedLibraries.map((lib) => (
                        <span key={lib} className="px-2 py-0.5 bg-blue-100 dark:bg-blue-900/50 text-blue-800 dark:text-blue-200 text-xs rounded">
                          {lib}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-gray-500">No libraries assigned</p>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Custom Drives */}
      <div className="mb-8">
        <h2 className="text-xl font-semibold mb-4">Registered Drives</h2>
        {customDrives.length === 0 ? (
          <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-6 text-sm text-gray-600 dark:text-gray-300">
            No custom drives registered. Click "Register Drive" to add a mount that isn’t auto-discovered.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {customDrives.map((drive) => (
              <div key={drive.id} className="bg-white dark:bg-gray-800 rounded-lg p-4 shadow border border-gray-100 dark:border-gray-700">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <HardDrive className="w-4 h-4 text-gray-500" />
                      <span className="font-semibold text-gray-900 dark:text-gray-100">{drive.name}</span>
                    </div>
                    <div className="text-xs text-gray-500 break-all">{drive.path}</div>
                    <div className="mt-2 text-xs text-gray-400 uppercase">Type: {drive.type}</div>
                  </div>
                  <button
                    onClick={() => deleteCustomDrive(drive)}
                    className="text-red-500 hover:text-red-600"
                    title="Remove drive"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Current Mappings */}
      <div>
        <h2 className="text-xl font-semibold mb-4">Current Mappings</h2>
        {mappings.length === 0 ? (
          <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-8 text-center">
            <AlertCircle className="w-12 h-12 text-gray-400 mx-auto mb-3" />
            <p className="text-gray-600 dark:text-gray-400 mb-4">No library-drive mappings configured</p>
            <button
              onClick={() => setShowAddMapping(true)}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
            >
              Create First Mapping
            </button>
          </div>
        ) : (
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow overflow-hidden">
            <table className="min-w-full">
              <thead className="bg-gray-50 dark:bg-gray-700">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                    Library
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                    Drive
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                    Destination
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                    Priority
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                    Status
                  </th>
                  <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                {mappings.map((mapping) => (
                  <tr key={mapping.id} className={!mapping.isActive ? 'opacity-50' : ''}>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        {getLibraryIcon(mapping.libraryType)}
                        <div>
                          <div className="text-sm font-medium">{mapping.libraryName}</div>
                          <div className="text-xs text-gray-500">{mapping.libraryType}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        {getDriveIcon(mapping.drivePath.includes('gdrive') ? 'gdrive' : 'network')}
                        <div>
                          <div className="text-sm">{mapping.driveName}</div>
                          <div className="text-xs text-gray-500">{mapping.drivePath}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="text-sm text-gray-700 dark:text-gray-300">
                        {mapping.relativePath ? `/${mapping.relativePath}` : '/'}
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 rounded">
                        {mapping.priority}
                      </span>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      {mapping.isActive ? (
                        <span className="flex items-center gap-1 text-green-600">
                          <CheckCircle className="w-4 h-4" />
                          <span className="text-sm">Active</span>
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 text-gray-500">
                          <AlertCircle className="w-4 h-4" />
                          <span className="text-sm">Inactive</span>
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-right">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          onClick={() => mapping.id && toggleMapping(mapping.id)}
                          className="p-1 hover:bg-gray-100 dark:hover:bg-gray-700 rounded"
                          title={mapping.isActive ? 'Deactivate' : 'Activate'}
                        >
                          {mapping.isActive ? 
                            <ToggleRight className="w-5 h-5 text-green-600" /> :
                            <ToggleLeft className="w-5 h-5 text-gray-400" />
                          }
                        </button>
                        <button
                          onClick={() => mapping.id && deleteMapping(mapping.id)}
                          className="p-1 hover:bg-gray-100 dark:hover:bg-gray-700 rounded"
                          title="Delete mapping"
                        >
                          <Trash2 className="w-5 h-5 text-red-600" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add Mapping Modal */}
      {showAddMapping && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-gray-800 rounded-lg max-w-md w-full p-6">
            <h3 className="text-lg font-semibold mb-4">Add Library-Drive Mapping</h3>
            
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium mb-2">Library</label>
                <select
                  value={selectedLibrary}
                  onChange={(e) => setSelectedLibrary(e.target.value)}
                  className="w-full px-3 py-2 border rounded-lg dark:bg-gray-700 dark:border-gray-600"
                >
                  <option value="">Select a library...</option>
                  {libraries.map((lib) => (
                    <option key={lib.id} value={lib.id}>
                      {lib.name} ({lib.type})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">Drive</label>
                <select
                  value={selectedDrive}
                  onChange={(e) => {
                    setSelectedDrive(e.target.value);
                    setSelectedFolder('');
                    setSelectedFolderDisplay('');
                  }}
                  className="w-full px-3 py-2 border rounded-lg dark:bg-gray-700 dark:border-gray-600"
                >
                  <option value="">Select a drive...</option>
                  {drives.map((drive) => (
                    <option key={drive.path} value={drive.path}>
                      {drive.name} - {formatBytes(drive.freeSpace)} free
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">Destination Folder</label>
                <div className="flex items-center gap-3">
                  <div className="flex-1 text-sm text-gray-600 dark:text-gray-300">
                    {selectedFolderDisplay || 'Drive root will be used'}
                  </div>
                  <button
                    onClick={openFolderBrowser}
                    disabled={!selectedDrive}
                    className="px-3 py-2 text-sm bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-600 disabled:opacity-50"
                  >
                    Browse
                  </button>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-3 mt-6">
              <button
                onClick={() => {
                  setShowAddMapping(false);
                  setSelectedLibrary('');
                  setSelectedDrive('');
                  setSelectedFolder('');
                  setSelectedFolderDisplay('');
                }}
                className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700"
              >
                Cancel
              </button>
              <button
                onClick={createMapping}
                disabled={!selectedLibrary || !selectedDrive}
                className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Create Mapping
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Drive Modal */}
      {showAddDrive && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-gray-800 rounded-lg max-w-md w-full p-6">
            <h3 className="text-lg font-semibold mb-4">Register Drive</h3>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium mb-2">Display Name</label>
                <input
                  type="text"
                  value={newDriveName}
                  onChange={(e) => setNewDriveName(e.target.value)}
                  className="w-full px-3 py-2 border rounded-lg dark:bg-gray-700 dark:border-gray-600"
                  placeholder="e.g. Azure CDN Storage"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">Mount Path</label>
                <input
                  type="text"
                  value={newDrivePath}
                  onChange={(e) => setNewDrivePath(e.target.value)}
                  className="w-full px-3 py-2 border rounded-lg dark:bg-gray-700 dark:border-gray-600 font-mono"
                  placeholder="/mnt/azure-cdn"
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">Drive Type</label>
                <select
                  value={newDriveType}
                  onChange={(e) => setNewDriveType(e.target.value as typeof newDriveType)}
                  className="w-full px-3 py-2 border rounded-lg dark:bg-gray-700 dark:border-gray-600"
                >
                  <option value="custom">Custom / Other</option>
                  <option value="network">Network</option>
                  <option value="gdrive">Google Drive</option>
                  <option value="local">Local</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-3 mt-6">
              <button
                onClick={() => {
                  setShowAddDrive(false);
                  resetDriveForm();
                }}
                className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700"
              >
                Cancel
              </button>
              <button
                onClick={submitNewDrive}
                disabled={addingDrive}
                className="px-4 py-2 bg-gray-900 text-white rounded-lg hover:bg-black disabled:opacity-50"
              >
                {addingDrive ? 'Registering…' : 'Register Drive'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Folder Browser Modal */}
      {isFolderBrowserOpen && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-gray-800 rounded-lg w-full max-w-2xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold">Select Destination Folder</h3>
              <button
                onClick={() => setIsFolderBrowserOpen(false)}
                className="px-2 py-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700"
              >
                Close
              </button>
            </div>

            <p className="text-sm text-gray-600 dark:text-gray-300 mb-4">
              Browse the folders on <span className="font-mono">{selectedDrive}</span>. Choose the destination where downloaded content should be stored.
            </p>

            {folderError && (
              <div className="mb-3 p-2 text-sm text-red-700 bg-red-100 rounded">
                {folderError}
              </div>
            )}

            {folderListing && (
              <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
                {folderListing.breadcrumbs.map((crumb, index) => (
                  <React.Fragment key={crumb.relativePath || 'root'}>
                    <button
                      onClick={() => handleNavigateToFolder(crumb.relativePath)}
                      className="text-blue-600 hover:underline"
                    >
                      {index === 0 ? crumb.name || '/' : crumb.name}
                    </button>
                    {index < folderListing.breadcrumbs.length - 1 && <span>/</span>}
                  </React.Fragment>
                ))}
              </div>
            )}

            <div className="border rounded-lg h-64 overflow-y-auto">
              {folderLoading ? (
                <div className="flex items-center justify-center h-full">
                  <Loader className="w-6 h-6 animate-spin" />
                </div>
              ) : folderListing && folderListing.directories.length > 0 ? (
                <ul>
                  {folderListing.directories.map((dir) => (
                    <li
                      key={dir.relativePath}
                      className="flex items-center justify-between px-4 py-2 border-b hover:bg-gray-50 dark:hover:bg-gray-700"
                    >
                      <button
                        onClick={() => handleNavigateToFolder(dir.relativePath)}
                        className="flex items-center gap-2 text-sm text-left"
                      >
                        <FolderOpen className="w-4 h-4" />
                        <span>{dir.name}</span>
                        {dir.hasSubdirectories && (
                          <span className="text-xs text-gray-400">(contains folders)</span>
                        )}
                      </button>
                      <button
                        onClick={() => handleSelectSpecificFolder(dir.relativePath)}
                        className="text-xs text-blue-600 hover:underline"
                      >
                        Use This Folder
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="p-4 text-sm text-gray-500">
                  No subfolders found in this location.
                </div>
              )}
            </div>

            <div className="flex justify-between items-center mt-4">
              <div className="text-sm text-gray-600 dark:text-gray-300">
                Current selection: {folderListing?.relativePath ? `/${folderListing.relativePath}` : '/'}
              </div>
              <button
                onClick={handleSelectCurrentFolder}
                className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
              >
                Use Current Folder
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Message Toast */}
      {message && (
        <div className={`fixed bottom-4 right-4 p-4 rounded-lg shadow-lg max-w-md ${
          message.type === 'success' ? 'bg-green-500 text-white' :
          message.type === 'error' ? 'bg-red-500 text-white' :
          'bg-blue-500 text-white'
        }`}>
          <div className="flex items-center gap-2">
            {message.type === 'success' && <CheckCircle className="w-5 h-5" />}
            {message.type === 'error' && <AlertCircle className="w-5 h-5" />}
            <span>{message.text}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export default LibraryDriveMappingPage;

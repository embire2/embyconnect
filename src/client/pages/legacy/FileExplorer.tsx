import React, { useState, useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import * as path from 'path-browserify';
import {
  Folder,
  File,
  HardDrive,
  Cloud,
  Upload,
  Download,
  Copy,
  Scissors,
  Trash2,
  RefreshCw,
  ChevronRight,
  ChevronLeft,
  Home,
  Plus,
  X,
  PlayCircle,
  PauseCircle,
  StopCircle,
  AlertCircle,
  CheckCircle,
  Clock,
  Activity,
  Settings,
  FolderOpen
} from 'lucide-react';
import MountWizard from '../components/MountWizard';

interface FileItem {
  name: string;
  path: string;
  type: 'file' | 'folder';
  size: number;
  modTime: string;
  mimeType?: string;
}

interface DriveMount {
  name: string;
  type: 'gdrive' | 's3' | 'azure';
  mountPath: string;
  remoteName: string;
  isActive: boolean;
  totalSpace?: number;
  usedSpace?: number;
  freeSpace?: number;
}

interface TransferJob {
  id: string;
  sourcePath: string;
  destinationPath: string;
  sourceMount: string;
  destinationMount: string;
  type: 'file' | 'folder';
  size?: number;
  status: 'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled' | 'stalled';
  progress: number;
  bytesTransferred: number;
  totalBytes: number;
  speed: string;
  eta: string;
  startTime?: string;
  endTime?: string;
  error?: string;
  currentFile?: string;
  filesTransferred: number;
  totalFiles: number;
  operation?: 'copy' | 'move';
  lastProgressAt?: number;
  stalledAt?: string;
  stalledReason?: string;
}

interface ClipboardItem {
  items: FileItem[];
  sourcePath: string;
  sourceMount: string;
  operation: 'copy' | 'cut';
}

const FileExplorer: React.FC = () => {
  const queryClient = useQueryClient();
  const [selectedMount, setSelectedMount] = useState<string>('');
  const [currentPath, setCurrentPath] = useState<string>('');
  const [selectedFiles, setSelectedFiles] = useState<Set<string>>(new Set());
  const [clipboard, setClipboard] = useState<ClipboardItem | null>(null);
  const [showTransfers, setShowTransfers] = useState(true);
  const [showMountWizard, setShowMountWizard] = useState(false);

  // Fetch mounts
  const { data: mounts, refetch: refetchMounts } = useQuery<DriveMount[]>({
    queryKey: ['mounts'],
    queryFn: async () => {
      const response = await fetch('/api/file-explorer/mounts', {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      if (!response.ok) throw new Error('Failed to fetch mounts');
      return response.json();
    },
    refetchInterval: 5000
  });

  // Fetch files
  const { data: files, isLoading: loadingFiles, refetch: refetchFiles } = useQuery<FileItem[]>({
    queryKey: ['files', selectedMount, currentPath],
    queryFn: async () => {
      if (!selectedMount) return [];
      
      const response = await fetch(`/api/file-explorer/files?mount=${selectedMount}&path=${encodeURIComponent(currentPath)}`, {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      if (!response.ok) throw new Error('Failed to fetch files');
      return response.json();
    },
    enabled: !!selectedMount
  });

  // Fetch transfers
  const { data: transfers } = useQuery<TransferJob[]>({
    queryKey: ['transfers'],
    queryFn: async () => {
      console.log('=== FETCHING TRANSFERS ===');
      const response = await fetch('/api/file-explorer/transfers', {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      if (!response.ok) throw new Error('Failed to fetch transfers');
      const data = await response.json();
      console.log(`Received ${data.length} transfers:`, data);
      data.forEach((transfer: any, index: number) => {
        console.log(`Transfer ${index + 1}:`, {
          id: transfer.id,
          status: transfer.status,
          progress: transfer.progress,
          speed: transfer.speed,
          eta: transfer.eta,
          operation: transfer.operation
        });
      });
      return data;
    },
    refetchInterval: 500  // Faster refresh for smoother real-time updates
  });

  // Mount drive mutation
  // Unmount drive mutation - using wizard service
  const unmountDrive = useMutation({
    mutationFn: async (name: string) => {
      const response = await fetch(`/api/mount-wizard/unmount/${name}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      if (!response.ok) throw new Error('Failed to unmount drive');
      return response.json();
    },
    onSuccess: () => {
      refetchMounts();
      if (selectedMount === unmountDrive.variables) {
        setSelectedMount('');
        setCurrentPath('');
      }
    }
  });

  // Create transfer mutation
  const createTransfer = useMutation({
    mutationFn: async (data: {
      sourcePath: string;
      destinationPath: string;
      sourceMount: string;
      destinationMount: string;
      operation: 'copy' | 'move';
    }) => {
      const response = await fetch('/api/file-explorer/transfer', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify(data)
      });
      if (!response.ok) throw new Error('Failed to create transfer');
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['transfers'] });
    }
  });

  // Transfer control mutations
  const pauseTransfer = useMutation({
    mutationFn: async (id: string) => {
      const response = await fetch(`/api/file-explorer/transfer/${id}/pause`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      if (!response.ok) throw new Error('Failed to pause transfer');
      return response.json();
    }
  });

  const resumeTransfer = useMutation({
    mutationFn: async (id: string) => {
      const response = await fetch(`/api/file-explorer/transfer/${id}/resume`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      if (!response.ok) throw new Error('Failed to resume transfer');
      return response.json();
    }
  });

  const cancelTransfer = useMutation({
    mutationFn: async (id: string) => {
      const response = await fetch(`/api/file-explorer/transfer/${id}/cancel`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      if (!response.ok) throw new Error('Failed to cancel transfer');
      return response.json();
    }
  });

  const clearCompletedTransfers = useMutation({
    mutationFn: async () => {
      const response = await fetch('/api/file-explorer/transfers/clear', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      if (!response.ok) throw new Error('Failed to clear transfers');
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['transfers'] });
    }
  });

  // Delete mount mutation
  const deleteMount = useMutation({
    mutationFn: async (mountName: string) => {
      const response = await fetch(`/api/file-explorer/mounts/${encodeURIComponent(mountName)}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      if (!response.ok) throw new Error('Failed to delete mount');
      return response.json();
    },
    onSuccess: () => {
      refetchMounts();
      setSelectedMount('');
      setCurrentPath('');
      setSelectedFiles(new Set());
    }
  });

  // Handle file/folder double click
  const handleItemDoubleClick = (item: FileItem) => {
    if (item.type === 'folder') {
      setCurrentPath(prev => prev ? `${prev}/${item.name}` : item.name);
      setSelectedFiles(new Set());
    }
  };

  // Handle file selection
  const handleItemClick = (item: FileItem, event: React.MouseEvent) => {
    if (event.ctrlKey || event.metaKey) {
      // Multi-select
      const newSelected = new Set(selectedFiles);
      if (newSelected.has(item.path)) {
        newSelected.delete(item.path);
      } else {
        newSelected.add(item.path);
      }
      setSelectedFiles(newSelected);
    } else if (event.shiftKey && selectedFiles.size > 0 && files) {
      // Range select
      const lastSelected = Array.from(selectedFiles).pop();
      const lastIndex = files.findIndex(f => f.path === lastSelected);
      const currentIndex = files.findIndex(f => f.path === item.path);
      
      if (lastIndex !== -1 && currentIndex !== -1) {
        const start = Math.min(lastIndex, currentIndex);
        const end = Math.max(lastIndex, currentIndex);
        const newSelected = new Set(selectedFiles);
        
        for (let i = start; i <= end; i++) {
          newSelected.add(files[i].path);
        }
        setSelectedFiles(newSelected);
      }
    } else {
      // Single select
      setSelectedFiles(new Set([item.path]));
    }
  };

  // Copy to clipboard
  const handleCopy = () => {
    if (selectedFiles.size === 0 || !files || !selectedMount) return;
    
    const selectedItems = files.filter(f => selectedFiles.has(f.path));
    const mount = mounts?.find(m => m.name === selectedMount);
    
    if (!mount) return;
    
    setClipboard({
      items: selectedItems,
      sourcePath: path.join(mount.mountPath, currentPath),
      sourceMount: selectedMount,
      operation: 'copy'
    });
  };

  // Cut to clipboard
  const handleCut = () => {
    if (selectedFiles.size === 0 || !files || !selectedMount) return;
    
    const selectedItems = files.filter(f => selectedFiles.has(f.path));
    const mount = mounts?.find(m => m.name === selectedMount);
    
    if (!mount) return;
    
    setClipboard({
      items: selectedItems,
      sourcePath: path.join(mount.mountPath, currentPath),
      sourceMount: selectedMount,
      operation: 'cut'
    });
  };

  // Paste from clipboard
  const handlePaste = async () => {
    if (!clipboard || !selectedMount) return;
    
    const destMount = mounts?.find(m => m.name === selectedMount);
    if (!destMount) return;
    
    for (const item of clipboard.items) {
      const sourcePath = path.join(clipboard.sourcePath, item.name);
      const destPath = path.join(destMount.mountPath, currentPath, item.name);
      
      await createTransfer.mutateAsync({
        sourcePath,
        destinationPath: destPath,
        sourceMount: clipboard.sourceMount,
        destinationMount: selectedMount,
        operation: clipboard.operation === 'cut' ? 'move' : 'copy'
      });
    }
    
    if (clipboard.operation === 'cut') {
      setClipboard(null);
    }
    
    setSelectedFiles(new Set());
    setTimeout(() => refetchFiles(), 1000);
  };

  // Delete selected files/folders
  const handleDelete = async () => {
    if (selectedFiles.size === 0 || !files || !selectedMount) return;
    
    const selectedItems = files.filter(f => selectedFiles.has(f.path));
    const mount = mounts?.find(m => m.name === selectedMount);
    
    if (!mount) return;
    
    // Build confirmation message
    const itemCount = selectedItems.length;
    const folderCount = selectedItems.filter(item => item.type === 'folder').length;
    const fileCount = itemCount - folderCount;
    
    let message = `Are you sure you want to permanently delete `;
    if (itemCount === 1) {
      const item = selectedItems[0];
      message += `${item.type === 'folder' ? 'folder' : 'file'} "${item.name}"?`;
      if (item.type === 'folder') {
        message += '\n\nThis will delete all files and subfolders inside it.';
      }
    } else {
      const parts = [];
      if (fileCount > 0) parts.push(`${fileCount} file${fileCount > 1 ? 's' : ''}`);
      if (folderCount > 0) parts.push(`${folderCount} folder${folderCount > 1 ? 's' : ''}`);
      message += parts.join(' and ') + '?';
      if (folderCount > 0) {
        message += '\n\nThis will delete all files and subfolders inside the selected folders.';
      }
    }
    
    if (!confirm(message)) return;
    
    // Delete each selected item
    for (const item of selectedItems) {
      const fullPath = path.join(mount.mountPath, currentPath, item.name);
      
      console.log('=== DELETING ITEM ===');
      console.log('Item:', item);
      console.log('Mount path:', mount.mountPath);
      console.log('Current path:', currentPath);
      console.log('Full path:', fullPath);
      console.log('Type:', item.type);
      console.log('Mount name:', selectedMount);
      
      try {
        const payload = {
          path: fullPath,
          type: item.type,
          mountName: selectedMount
        };
        console.log('Sending delete request:', payload);
        
        const response = await fetch('/api/file-explorer/delete', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${localStorage.getItem('token')}`
          },
          body: JSON.stringify(payload)
        });
        
        const result = await response.json();
        console.log('Delete response:', result);
        
        if (!response.ok) {
          console.error('Delete failed:', result);
          alert(`Failed to delete ${item.name}: ${result.error || 'Unknown error'}\n\nDetails: ${result.details || 'No details'}`);
        } else {
          console.log(`Successfully deleted: ${item.name}`);
        }
      } catch (error) {
        console.error('Delete request error:', error);
        alert(`Failed to delete ${item.name}: ${error}`);
      }
    }
    
    // Clear selection and refresh
    setSelectedFiles(new Set());
    setTimeout(() => refetchFiles(), 500);
  };

  // Navigate back
  const handleNavigateBack = () => {
    const parts = currentPath.split('/');
    parts.pop();
    setCurrentPath(parts.join('/'));
    setSelectedFiles(new Set());
  };

  // Navigate to home
  const handleNavigateHome = () => {
    setCurrentPath('');
    setSelectedFiles(new Set());
  };

  // Format file size
  const formatSize = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
  };

  // Format date
  const formatDate = (dateStr: string): string => {
    if (!dateStr) return '—';
    
    try {
      const date = new Date(dateStr);
      
      // Check if date is invalid
      if (isNaN(date.getTime())) {
        console.warn('Invalid date:', dateStr);
        return '—';
      }
      
      // Check if date is a placeholder (year 2000 or before 2005)
      if (date.getFullYear() <= 2005) {
        return '—'; // S3 and some systems use old dates as placeholders
      }
      
      // Format as relative time if recent
      const now = new Date();
      const diffMs = now.getTime() - date.getTime();
      const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
      
      if (diffDays < 0) {
        // Future date (shouldn't happen)
        return date.toLocaleDateString();
      } else if (diffDays === 0) {
        // Today - show time
        return `Today ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
      } else if (diffDays === 1) {
        return 'Yesterday';
      } else if (diffDays < 7) {
        return `${diffDays} days ago`;
      } else if (diffDays < 30) {
        const weeks = Math.floor(diffDays / 7);
        return `${weeks} week${weeks > 1 ? 's' : ''} ago`;
      } else if (diffDays < 365) {
        const months = Math.floor(diffDays / 30);
        return `${months} month${months > 1 ? 's' : ''} ago`;
      } else {
        // Show full date for older items
        return date.toLocaleDateString();
      }
    } catch (error) {
      console.error('Error formatting date:', error, dateStr);
      return '—';
    }
  };

  // Get drive icon
  const getDriveIcon = (type: string) => {
    switch (type) {
      case 'gdrive':
        return <Cloud className="h-5 w-5" />;
      case 's3':
      case 'azure':
        return <HardDrive className="h-5 w-5" />;
      default:
        return <Folder className="h-5 w-5" />;
    }
  };

  // Get status color
  const getStatusColor = (status: string) => {
    switch (status) {
      case 'running':
        return 'text-blue-600';
      case 'completed':
        return 'text-green-600';
      case 'failed':
        return 'text-red-600';
      case 'paused':
        return 'text-yellow-600';
      case 'stalled':
        return 'text-orange-600';
      case 'cancelled':
        return 'text-gray-600';
      default:
        return 'text-gray-400';
    }
  };

  // Get status icon
  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'running':
        return <Activity className="h-4 w-4 animate-pulse" />;
      case 'completed':
        return <CheckCircle className="h-4 w-4" />;
      case 'failed':
        return <AlertCircle className="h-4 w-4" />;
      case 'paused':
        return <PauseCircle className="h-4 w-4" />;
      case 'stalled':
        return <AlertCircle className="h-4 w-4 text-orange-500" />;
      case 'cancelled':
        return <StopCircle className="h-4 w-4" />;
      default:
        return <Clock className="h-4 w-4" />;
    }
  };

  // Import path for proper path operations
  const path = {
    join: (...parts: string[]) => parts.filter(p => p).join('/')
  };

  return (
    <div className="flex h-full">
      {/* Sidebar - Drive List */}
      <div className="w-64 bg-gray-50 border-r border-gray-200 flex flex-col">
        <div className="p-4 border-b border-gray-200">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold">Drives</h2>
            <button
              onClick={() => setShowMountWizard(true)}
              className="p-2 bg-blue-600 text-white hover:bg-blue-700 rounded-lg flex items-center justify-center"
              title="Add New Drive"
            >
              <Plus className="h-5 w-5" />
            </button>
          </div>
          
          <div className="space-y-2">
            {mounts?.map(mount => (
              <div
                key={mount.name}
                className={`p-2 rounded-lg cursor-pointer transition-colors ${
                  selectedMount === mount.name ? 'bg-blue-100 text-blue-700' : 'hover:bg-gray-100'
                }`}
                onClick={() => {
                  setSelectedMount(mount.name);
                  setCurrentPath('');
                  setSelectedFiles(new Set());
                }}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    {getDriveIcon(mount.type)}
                    <span className="font-medium">{mount.name}</span>
                  </div>
                  <div className="flex items-center space-x-2">
                    {mount.isActive && (
                      <div className="w-2 h-2 bg-green-500 rounded-full" />
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        if (confirm(`Are you sure you want to delete ${mount.name}?`)) {
                          deleteMount.mutate(mount.name);
                        }
                      }}
                      className="p-1 hover:bg-red-100 rounded text-red-500 hover:text-red-700"
                      title="Delete mount"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                
                {mount.totalSpace && (
                  <div className="mt-2 text-xs text-gray-500">
                    <div className="flex justify-between">
                      <span>Used:</span>
                      <span>{formatSize(mount.usedSpace || 0)}</span>
                    </div>
                    <div className="w-full bg-gray-200 rounded-full h-1 mt-1">
                      <div
                        className="bg-blue-500 h-1 rounded-full"
                        style={{
                          width: `${((mount.usedSpace || 0) / mount.totalSpace) * 100}%`
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            ))}
            
            {(!mounts || mounts.length === 0) && (
              <div className="text-center text-gray-500 py-4">
                No drives mounted
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col">
        {/* Toolbar */}
        <div className="bg-white border-b border-gray-200 p-3">
          <div className="flex items-center space-x-2">
            <button
              onClick={handleNavigateBack}
              disabled={!currentPath}
              className="p-2 hover:bg-gray-100 rounded disabled:opacity-50"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            
            <button
              onClick={handleNavigateHome}
              className="p-2 hover:bg-gray-100 rounded"
            >
              <Home className="h-4 w-4" />
            </button>
            
            <div className="flex-1 flex items-center space-x-1 bg-gray-50 rounded px-3 py-1">
              <span className="text-sm text-gray-500">{selectedMount || 'No drive selected'}</span>
              {currentPath && (
                <>
                  <ChevronRight className="h-3 w-3 text-gray-400" />
                  <span className="text-sm">{currentPath}</span>
                </>
              )}
            </div>
            
            <button
              onClick={refetchFiles}
              className="p-2 hover:bg-gray-100 rounded"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            
            <div className="h-6 w-px bg-gray-300" />
            
            <button
              onClick={handleCopy}
              disabled={selectedFiles.size === 0}
              className="p-2 hover:bg-gray-100 rounded disabled:opacity-50"
              title="Copy"
            >
              <Copy className="h-4 w-4" />
            </button>
            
            <button
              onClick={handleCut}
              disabled={selectedFiles.size === 0}
              className="p-2 hover:bg-gray-100 rounded disabled:opacity-50"
              title="Cut"
            >
              <Scissors className="h-4 w-4" />
            </button>
            
            <button
              onClick={handlePaste}
              disabled={!clipboard || !selectedMount}
              className="p-2 hover:bg-gray-100 rounded disabled:opacity-50"
              title="Paste"
            >
              <Download className="h-4 w-4" />
            </button>
            
            <button
              onClick={handleDelete}
              disabled={selectedFiles.size === 0}
              className="p-2 hover:bg-gray-100 rounded disabled:opacity-50 text-red-500"
              title="Delete"
            >
              <Trash2 className="h-4 w-4" />
            </button>
            
            <div className="h-6 w-px bg-gray-300" />
            
            <button
              onClick={() => setShowTransfers(!showTransfers)}
              className={`p-2 rounded ${showTransfers ? 'bg-blue-100' : 'hover:bg-gray-100'}`}
              title="Toggle Transfers"
            >
              <Activity className="h-4 w-4" />
              {transfers && transfers.filter(t => t.status === 'running').length > 0 && (
                <span className="ml-1 text-xs bg-blue-600 text-white rounded-full px-1">
                  {transfers.filter(t => t.status === 'running').length}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* File Browser */}
        <div className={`flex-1 overflow-auto ${showTransfers ? 'h-1/2' : ''}`}>
          {loadingFiles ? (
            <div className="flex items-center justify-center h-full">
              <RefreshCw className="h-8 w-8 animate-spin text-gray-400" />
            </div>
          ) : !selectedMount ? (
            <div className="flex flex-col items-center justify-center h-full text-gray-500">
              <Folder className="h-16 w-16 mb-4" />
              <p className="text-lg">Select a drive to browse files</p>
            </div>
          ) : (
            <div className="p-4">
              <div className="grid grid-cols-1 gap-2">
                {files?.map(file => (
                  <div
                    key={file.path}
                    className={`flex items-center p-3 rounded-lg border cursor-pointer transition-all ${
                      selectedFiles.has(file.path)
                        ? 'border-blue-500 bg-blue-50'
                        : 'border-gray-200 hover:bg-gray-50'
                    }`}
                    onClick={(e) => handleItemClick(file, e)}
                    onDoubleClick={() => handleItemDoubleClick(file)}
                  >
                    <div className="flex-shrink-0 mr-3">
                      {file.type === 'folder' ? (
                        <FolderOpen className="h-5 w-5 text-blue-600" />
                      ) : (
                        <File className="h-5 w-5 text-gray-400" />
                      )}
                    </div>
                    
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{file.name}</p>
                      <p className="text-xs text-gray-500">
                        {file.type === 'file' ? formatSize(file.size) : 'Folder'} • {formatDate(file.modTime)}
                      </p>
                    </div>
                  </div>
                ))}
                
                {files?.length === 0 && (
                  <div className="text-center text-gray-500 py-8">
                    Empty folder
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Transfer Queue */}
        {showTransfers && (
          <div className="h-1/2 border-t border-gray-200 bg-gray-50 overflow-auto">
            <div className="p-4">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-semibold">Transfers</h3>
                <button
                  onClick={() => clearCompletedTransfers.mutate()}
                  disabled={clearCompletedTransfers.isPending}
                  className={`text-sm ${clearCompletedTransfers.isPending ? 'text-gray-400 cursor-not-allowed' : 'text-blue-600 hover:text-blue-700'}`}
                >
                  {clearCompletedTransfers.isPending ? 'Clearing...' : 'Clear Completed'}
                </button>
              </div>
              
              <div className="space-y-3">
                {transfers?.map(transfer => (
                  <div
                    key={transfer.id}
                    className="bg-white rounded-lg p-4 shadow-sm"
                  >
                    <div className="flex items-start justify-between mb-2">
                      <div className="flex items-start space-x-3">
                        <div className={getStatusColor(transfer.status)}>
                          {getStatusIcon(transfer.status)}
                        </div>
                        
                        <div className="flex-1">
                          <p className="text-sm font-medium">
                            {transfer.sourcePath.split('/').pop()} → {transfer.destinationPath.split('/').pop()}
                          </p>
                          <p className="text-xs text-gray-500">
                            {transfer.sourceMount} → {transfer.destinationMount}
                          </p>
                          
                          {transfer.currentFile && (
                            <p className="text-xs text-gray-600 mt-1">
                              Current: {transfer.currentFile}
                            </p>
                          )}
                          {transfer.status === 'stalled' && (
                            <p className="text-xs text-orange-600 mt-1">
                              Stalled after moving {formatSize(transfer.bytesTransferred)}. Use the resume button to continue without duplicating files.
                            </p>
                          )}
                        </div>
                      </div>
                      
                      <div className="flex items-center space-x-1">
                        {transfer.status === 'running' && (
                          <button
                            onClick={() => pauseTransfer.mutate(transfer.id)}
                            className="p-1 hover:bg-gray-100 rounded"
                          >
                            <PauseCircle className="h-4 w-4" />
                          </button>
                        )}
                        
                        {(transfer.status === 'paused' || transfer.status === 'stalled') && (
                          <button
                            onClick={() => resumeTransfer.mutate(transfer.id)}
                            className="p-1 hover:bg-gray-100 rounded"
                            title="Resume transfer"
                          >
                            <PlayCircle className="h-4 w-4" />
                          </button>
                        )}
                        
                        {(transfer.status === 'running' || transfer.status === 'paused' || transfer.status === 'pending' || transfer.status === 'stalled') && (
                          <button
                            onClick={() => cancelTransfer.mutate(transfer.id)}
                            className="p-1 hover:bg-gray-100 rounded"
                          >
                            <StopCircle className="h-4 w-4" />
                          </button>
                        )}
                        
                        {(transfer.status === 'failed' || transfer.status === 'cancelled') && (
                          <button
                            onClick={() => resumeTransfer.mutate(transfer.id)}
                            className="p-1 hover:bg-gray-100 rounded"
                            title="Retry"
                          >
                            <RefreshCw className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                    
                    {(() => {
                      console.log(`Transfer ${transfer.id} status check: "${transfer.status}" === "running"? ${transfer.status === 'running'}`);
                      console.log(`Transfer details:`, { 
                        id: transfer.id, 
                        status: transfer.status, 
                        progress: transfer.progress, 
                        speed: transfer.speed, 
                        eta: transfer.eta 
                      });
                      return transfer.status === 'running' || transfer.status === 'stalled';
                    })() && (
                      <>
                        {/* Enhanced Progress Bar */}
                        <div className="mb-3">
                          <div className="flex justify-between text-sm font-medium text-gray-700 mb-1">
                            <span>
                              {formatSize(transfer.bytesTransferred)} / {formatSize(transfer.totalBytes)}
                            </span>
                            <span className="text-blue-600">{transfer.progress.toFixed(1)}%</span>
                          </div>
                          <div className="w-full bg-gray-200 rounded-full h-3 shadow-inner">
                            <div
                              className={`h-3 rounded-full transition-all duration-300 flex items-center justify-end pr-2 ${transfer.status === 'stalled' ? 'bg-gradient-to-r from-orange-400 to-orange-500' : 'bg-gradient-to-r from-blue-500 to-blue-600'}`}
                              style={{ width: `${Math.max(transfer.progress, 2)}%` }}
                            >
                              {transfer.progress > 10 && (
                                <span className="text-[10px] text-white font-semibold">
                                  {transfer.progress.toFixed(0)}%
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        
                        {/* Current File Being Transferred */}
                        {transfer.currentFile && (
                          <div className="mb-3 p-2 bg-blue-50 rounded border-l-4 border-blue-400">
                            <div className="flex items-center gap-2 text-sm">
                              <File className="w-4 h-4 text-blue-600 flex-shrink-0" />
                              <div className="min-w-0 flex-1">
                                <div className="text-gray-600 text-xs">Currently transferring:</div>
                                <div className="font-medium text-gray-800 truncate" title={transfer.currentFile}>
                                  {transfer.currentFile}
                                </div>
                              </div>
                            </div>
                          </div>
                        )}
                        
                        {/* Transfer Statistics Grid */}
                        <div className="grid grid-cols-3 gap-2 text-xs">
                          <div className="bg-gray-50 rounded p-2">
                            <div className="text-gray-500">Speed</div>
                            <div className="font-semibold text-gray-700">{transfer.speed || '0 B/s'}</div>
                          </div>
                          <div className="bg-gray-50 rounded p-2">
                            <div className="text-gray-500">ETA</div>
                            <div className="font-semibold text-gray-700">{transfer.eta || 'Unknown'}</div>
                          </div>
                          <div className="bg-gray-50 rounded p-2">
                            <div className="text-gray-500">Files</div>
                            <div className="font-semibold text-gray-700">
                              {transfer.filesTransferred}/{transfer.totalFiles}
                            </div>
                          </div>
                        </div>
                        
                        {/* Operation Type Badge */}
                        <div className="mt-2 flex items-center gap-2">
                          <span className={`inline-flex items-center px-2 py-1 rounded text-xs font-medium ${
                            transfer.operation === 'move' 
                              ? 'bg-orange-100 text-orange-800' 
                              : 'bg-blue-100 text-blue-800'
                          }`}>
                            {transfer.operation === 'move' ? 'Moving (Cut)' : 'Copying'}
                          </span>
                          {transfer.startTime && (
                            <span className="text-xs text-gray-500">
                              Started: {new Date(transfer.startTime).toLocaleTimeString()}
                            </span>
                          )}
                        </div>
                      </>
                    )}
                    
                    {transfer.error && (
                      <p className="text-xs text-red-600 mt-2">{transfer.error}</p>
                    )}
                  </div>
                ))}
                
                {(!transfers || transfers.length === 0) && (
                  <div className="text-center text-gray-500 py-8">
                    No active transfers
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Mount Wizard */}
      <MountWizard
        isOpen={showMountWizard}
        onClose={() => setShowMountWizard(false)}
        onSuccess={() => {
          queryClient.invalidateQueries({ queryKey: ['mounts'] });
          setShowMountWizard(false);
        }}
      />

      {/* Old Mount Dialog - Removed */}
      {false && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-6">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-lg font-semibold">Mount Drive</h3>
              <button
                onClick={() => setShowMountDialog(false)}
                className="p-1 hover:bg-gray-100 rounded"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium mb-1">Drive Type</label>
                <select
                  value={mountType}
                  onChange={(e) => setMountType(e.target.value as 'gdrive' | 's3')}
                  className="w-full px-3 py-2 border rounded-lg"
                >
                  <option value="gdrive">Google Drive</option>
                  <option value="s3">S3-Compatible Storage</option>
                </select>
              </div>
              
              <div>
                <label className="block text-sm font-medium mb-1">Name</label>
                <input
                  type="text"
                  value={mountForm.name}
                  onChange={(e) => setMountForm({ ...mountForm, name: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg"
                  placeholder="My Drive"
                />
              </div>
              
              {mountType === 'gdrive' ? (
                <>
                  <div>
                    <label className="block text-sm font-medium mb-1">Remote Name</label>
                    <input
                      type="text"
                      value={mountForm.remoteName}
                      onChange={(e) => setMountForm({ ...mountForm, remoteName: e.target.value })}
                      className="w-full px-3 py-2 border rounded-lg"
                      placeholder="gdrive-personal"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="block text-sm font-medium mb-1">Endpoint</label>
                    <input
                      type="text"
                      value={mountForm.endpoint}
                      onChange={(e) => setMountForm({ ...mountForm, endpoint: e.target.value })}
                      className="w-full px-3 py-2 border rounded-lg"
                      placeholder="https://s3.amazonaws.com"
                    />
                  </div>
                  
                  <div>
                    <label className="block text-sm font-medium mb-1">Access Key</label>
                    <input
                      type="text"
                      value={mountForm.accessKey}
                      onChange={(e) => setMountForm({ ...mountForm, accessKey: e.target.value })}
                      className="w-full px-3 py-2 border rounded-lg"
                    />
                  </div>
                  
                  <div>
                    <label className="block text-sm font-medium mb-1">Secret Key</label>
                    <input
                      type="password"
                      value={mountForm.secretKey}
                      onChange={(e) => setMountForm({ ...mountForm, secretKey: e.target.value })}
                      className="w-full px-3 py-2 border rounded-lg"
                    />
                  </div>
                  
                  <div>
                    <label className="block text-sm font-medium mb-1">Bucket</label>
                    <input
                      type="text"
                      value={mountForm.bucket}
                      onChange={(e) => setMountForm({ ...mountForm, bucket: e.target.value })}
                      className="w-full px-3 py-2 border rounded-lg"
                      placeholder="my-bucket"
                    />
                  </div>
                </>
              )}
              
              <div>
                <label className="block text-sm font-medium mb-1">Mount Path</label>
                <input
                  type="text"
                  value={mountForm.mountPath}
                  onChange={(e) => setMountForm({ ...mountForm, mountPath: e.target.value })}
                  className="w-full px-3 py-2 border rounded-lg"
                  placeholder="/mnt/my-drive"
                />
              </div>
              
              <div className="flex justify-end space-x-2 pt-4">
                <button
                  onClick={() => {}}
                  className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  onClick={() => {
                    mountDrive.mutate({
                      type: mountType,
                      ...mountForm
                    });
                  }}
                  disabled={!mountForm.name || !mountForm.mountPath}
                  className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
                >
                  Mount
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default FileExplorer;

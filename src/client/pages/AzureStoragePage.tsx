import React, { useState, useEffect } from 'react';
import { useAuthStore } from '../stores/auth';
import {
  Cloud,
  CheckCircle,
  AlertCircle,
  Loader,
  Trash2,
  Plus,
  Server,
  Key,
  Database,
  Package
} from 'lucide-react';

interface AzureMount {
  remoteName: string;
  containerName: string;
  mountPath: string;
  status: 'mounted' | 'configured' | 'error';
  accountName: string;
}

export function AzureStoragePage() {
  const [accountName, setAccountName] = useState('');
  const [accountKey, setAccountKey] = useState('');
  const [sasUrl, setSasUrl] = useState('');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [containerName, setContainerName] = useState('');
  const [storageName, setStorageName] = useState('');
  const [mountPath, setMountPath] = useState('/mnt/azure-');
  const [prefix, setPrefix] = useState('');
  const [authMethod, setAuthMethod] = useState<'key' | 'sas'>('key');
  
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [configured, setConfigured] = useState<string[]>([]);
  const [mounted, setMounted] = useState<AzureMount[]>([]);
  const [availableContainers, setAvailableContainers] = useState<string[]>([]);
  const [showContainerList, setShowContainerList] = useState(false);
  
  const token = useAuthStore((state) => state.token);

  useEffect(() => {
    loadAzureStorages();
  }, []);

  useEffect(() => {
    // Auto-update mount path based on storage name
    if (storageName) {
      const safeName = storageName.toLowerCase().replace(/[^a-z0-9]/g, '-');
      setMountPath(`/mnt/azure-${safeName}`);
    }
  }, [storageName]);

  const loadAzureStorages = async () => {
    try {
      const response = await fetch('/api/azure/list', {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      
      if (response.ok) {
        const data = await response.json();
        setConfigured(data.configured || []);
        setMounted(data.mounted || []);
      }
    } catch (error) {
      console.error('Failed to load Azure storages:', error);
    }
  };

  const listContainers = async () => {
    if (!accountName || !accountKey) {
      setMessage({ type: 'error', text: 'Please enter account name and key first' });
      return;
    }

    setLoading(true);
    setMessage(null);
    
    try {
      const response = await fetch('/api/azure/list-containers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ accountName, accountKey })
      });

      if (response.ok) {
        const data = await response.json();
        setAvailableContainers(data.containers || []);
        setShowContainerList(true);
        if (data.containers.length === 0) {
          setMessage({ type: 'info', text: 'No containers found. Create one in Azure Portal first.' });
        }
      } else {
        const error = await response.json().catch(() => ({}));
        const message = [error.error, error.details].filter(Boolean).join(': ') || 'Failed to list containers. Check your credentials.';
        setMessage({ type: 'error', text: message });
      }
    } catch (error) {
      setMessage({ type: 'error', text: (error as Error).message || 'Failed to connect to Azure Storage' });
    } finally {
      setLoading(false);
    }
  };

  const configureAndMount = async () => {
    if (!storageName || !accountName || !containerName) {
      setMessage({ type: 'error', text: 'Storage name, account name, and container are required' });
      return;
    }

    if (authMethod === 'key' && !accountKey) {
      setMessage({ type: 'error', text: 'Account key is required for key authentication' });
      return;
    }

    if (authMethod === 'sas' && !sasUrl) {
      setMessage({ type: 'error', text: 'SAS URL is required for SAS authentication' });
      return;
    }

    setLoading(true);
    setMessage(null);

    try {
      // Step 1: Configure Azure storage
      const configResponse = await fetch('/api/azure/configure', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          storageName,
          accountName,
          accountKey: authMethod === 'key' ? accountKey : undefined,
          sasUrl: authMethod === 'sas' ? sasUrl : undefined,
          containerName,
          endpointUrl: endpointUrl || undefined
        })
      });

      if (!configResponse.ok) {
        const error = await configResponse.json().catch(() => ({}));
        const message = [error.error, error.details].filter(Boolean).join(': ') || 'Failed to configure Azure storage';
        throw new Error(message);
      }

      // Step 2: Mount the storage
      const mountResponse = await fetch('/api/azure/mount', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          storageName,
          containerName,
          mountPath,
          prefix: prefix || undefined
        })
      });

      if (mountResponse.ok) {
        setMessage({ type: 'success', text: `Azure storage mounted successfully at ${mountPath}` });
        loadAzureStorages();
        // Clear form
        setStorageName('');
        setAccountName('');
        setAccountKey('');
        setSasUrl('');
        setEndpointUrl('');
        setContainerName('');
        setPrefix('');
        setAuthMethod('key');
        setAvailableContainers([]);
        setShowContainerList(false);
      } else {
        const error = await mountResponse.json().catch(() => ({}));
        const message = [error.error, error.details].filter(Boolean).join(': ') || 'Failed to mount Azure storage';
        throw new Error(message);
      }
    } catch (error) {
      setMessage({ type: 'error', text: (error as Error).message });
    } finally {
      setLoading(false);
    }
  };

  const unmountStorage = async (mountPath: string) => {
    setLoading(true);
    setMessage(null);

    try {
      const response = await fetch('/api/azure/unmount', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ mountPath })
      });

      if (response.ok) {
        setMessage({ type: 'success', text: 'Azure storage unmounted successfully' });
        loadAzureStorages();
      } else {
        setMessage({ type: 'error', text: 'Failed to unmount storage' });
      }
    } catch (error) {
      setMessage({ type: 'error', text: 'Failed to unmount storage' });
    } finally {
      setLoading(false);
    }
  };

  const deleteStorage = async (storageName: string) => {
    if (!confirm(`Are you sure you want to delete ${storageName}? This will unmount and remove the configuration.`)) {
      return;
    }

    setLoading(true);
    setMessage(null);

    try {
      const response = await fetch(`/api/azure/delete/${storageName}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });

      if (response.ok) {
        setMessage({ type: 'success', text: 'Azure storage deleted successfully' });
        loadAzureStorages();
      } else {
        setMessage({ type: 'error', text: 'Failed to delete storage' });
      }
    } catch (error) {
      setMessage({ type: 'error', text: 'Failed to delete storage' });
    } finally {
      setLoading(false);
    }
  };

  const mountConfiguredStorage = async (remoteName: string) => {
    const container = prompt('Enter container name:');
    if (!container) return;

    setLoading(true);
    setMessage(null);

    try {
      const response = await fetch('/api/azure/mount', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          storageName: remoteName.replace('azure-', ''),
          containerName: container,
          mountPath: `/mnt/${remoteName}`,
          prefix: ''
        })
      });

      if (response.ok) {
        setMessage({ type: 'success', text: 'Storage mounted successfully' });
        loadAzureStorages();
      } else {
        const error = await response.json().catch(() => ({}));
        const message = [error.error, error.details].filter(Boolean).join(': ') || 'Failed to mount storage';
        setMessage({ type: 'error', text: message });
      }
    } catch (error) {
      setMessage({ type: 'error', text: (error as Error).message || 'Failed to mount storage' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="mb-8">
        <h1 className="text-3xl font-bold mb-2">Azure Blob Storage</h1>
        <p className="text-gray-600">Mount Azure Blob Storage containers for cloud storage</p>
      </div>

      {message && (
        <div className={`mb-6 p-4 rounded-lg flex items-start gap-3 ${
          message.type === 'success' ? 'bg-green-50 dark:bg-green-900/20 text-green-800 dark:text-green-200' :
          message.type === 'error' ? 'bg-red-50 dark:bg-red-900/20 text-red-800 dark:text-red-200' :
          'bg-blue-50 dark:bg-blue-900/20 text-blue-800 dark:text-blue-200'
        }`}>
          {message.type === 'success' && <CheckCircle className="h-5 w-5 flex-shrink-0 mt-0.5" />}
          {message.type === 'error' && <AlertCircle className="h-5 w-5 flex-shrink-0 mt-0.5" />}
          {message.type === 'info' && <AlertCircle className="h-5 w-5 flex-shrink-0 mt-0.5" />}
          <span className="text-sm">{message.text}</span>
        </div>
      )}

      {/* Mounted Storages */}
      {mounted.length > 0 && (
        <div className="mb-8">
          <h2 className="text-xl font-semibold mb-4">Mounted Azure Storages</h2>
          <div className="space-y-3">
            {mounted.map((mount) => (
              <div key={mount.mountPath} className="flex items-center justify-between bg-white dark:bg-gray-800 rounded-lg shadow p-4">
                <div className="flex items-center gap-4">
                  <Cloud className="h-6 w-6 text-blue-500" />
                  <div>
                    <div className="font-medium">{mount.remoteName}</div>
                    <div className="text-sm text-gray-600">
                      Container: {mount.containerName} • Account: {mount.accountName}
                    </div>
                    <div className="text-xs text-gray-500">{mount.mountPath}</div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-1 bg-green-100 text-green-800 rounded text-xs font-medium">
                    Mounted
                  </span>
                  <button
                    onClick={() => unmountStorage(mount.mountPath)}
                    disabled={loading}
                    className="p-2 text-orange-600 hover:bg-orange-50 dark:hover:bg-orange-900/20 rounded-lg transition-colors"
                    title="Unmount storage"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </button>
                  <button
                    onClick={() => deleteStorage(mount.remoteName)}
                    disabled={loading}
                    className="p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors"
                    title="Delete storage configuration"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Configured but not mounted */}
      {configured.filter(c => !mounted.find(m => m.remoteName === c)).length > 0 && (
        <div className="mb-8">
          <h2 className="text-xl font-semibold mb-4">Configured Storages (Not Mounted)</h2>
          <div className="space-y-2">
            {configured.filter(c => !mounted.find(m => m.remoteName === c)).map((storage) => (
              <div key={storage} className="flex items-center justify-between bg-gray-50 dark:bg-gray-800 rounded-lg p-3">
                <div className="flex items-center gap-3">
                  <Database className="w-5 h-5 text-gray-400" />
                  <div className="font-medium">{storage}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => mountConfiguredStorage(storage)}
                    disabled={loading}
                    className="px-3 py-1 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors text-sm"
                  >
                    Mount
                  </button>
                  <button
                    onClick={() => deleteStorage(storage)}
                    disabled={loading}
                    className="p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors"
                    title="Delete storage configuration"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Add New Azure Storage */}
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-lg p-6">
        <h2 className="text-xl font-semibold mb-6">Add New Azure Storage</h2>
        
        <div className="space-y-4">
          {/* Storage Name */}
          <div>
            <label className="block text-sm font-medium mb-2">
              Storage Name
              <span className="text-gray-500 font-normal ml-2">(friendly name)</span>
            </label>
            <input
              type="text"
              value={storageName}
              onChange={(e) => setStorageName(e.target.value)}
              placeholder="e.g., production, backup, media"
              className="w-full px-3 py-2 border rounded-lg dark:bg-gray-700 dark:border-gray-600"
              disabled={loading}
            />
            <p className="text-xs text-gray-500 mt-1">A friendly name for this storage mount</p>
          </div>

          {/* Account Name */}
          <div>
            <label className="block text-sm font-medium mb-2 flex items-center gap-2">
              <Server className="w-4 h-4" />
              Storage Account Name
            </label>
            <input
              type="text"
              value={accountName}
              onChange={(e) => setAccountName(e.target.value)}
              placeholder="mystorageaccount"
              className="w-full px-3 py-2 border rounded-lg dark:bg-gray-700 dark:border-gray-600"
              disabled={loading}
            />
            <p className="text-xs text-gray-500 mt-1">Your Azure Storage account name (without .blob.core.windows.net)</p>
          </div>

          {/* Authentication Method */}
          <div className="md:col-span-2">
            <label className="block text-sm font-medium mb-2">Authentication Method</label>
            <div className="flex items-center gap-2">
              {[
                { value: 'key' as const, label: 'Account Key' },
                { value: 'sas' as const, label: 'SAS URL' }
              ].map(({ value, label }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setAuthMethod(value)}
                  className={`px-3 py-1 rounded-full text-sm border ${
                    authMethod === value
                      ? 'bg-blue-100 text-blue-800 border-blue-200'
                      : 'bg-gray-100 text-gray-600 border-gray-200 hover:bg-gray-200'
                  }`}
                  disabled={loading}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {authMethod === 'key' ? (
            <div>
              <label className="block text-sm font-medium mb-2 flex items-center gap-2">
                <Key className="w-4 h-4" />
                Storage Account Key
              </label>
              <input
                type="password"
                value={accountKey}
                onChange={(e) => setAccountKey(e.target.value)}
                placeholder="Enter your storage account key"
                className="w-full px-3 py-2 border rounded-lg dark:bg-gray-700 dark:border-gray-600 font-mono text-sm"
                disabled={loading}
              />
              <p className="text-xs text-gray-500 mt-1">Found in Azure Portal → Storage Account → Access Keys</p>
            </div>
          ) : (
            <div className="md:col-span-2">
              <label className="block text-sm font-medium mb-2">SAS URL</label>
              <textarea
                value={sasUrl}
                onChange={(e) => setSasUrl(e.target.value)}
                placeholder="https://storageaccount.blob.core.windows.net/?sv=..."
                className="w-full px-3 py-2 border rounded-lg dark:bg-gray-700 dark:border-gray-600 font-mono text-xs h-24"
                disabled={loading}
              />
              <p className="text-xs text-gray-500 mt-1">Use a container-scoped SAS URL with Read/List (and Write if uploads are required).</p>
            </div>
          )}

          {/* List Containers Button */}
          {authMethod === 'key' && accountName && accountKey && (
            <div>
              <button
                onClick={listContainers}
                disabled={loading}
                className="px-4 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600 transition-colors disabled:opacity-50 flex items-center gap-2"
              >
                {loading ? (
                  <Loader className="w-4 h-4 animate-spin" />
                ) : (
                  <Package className="w-4 h-4" />
                )}
                List Containers
              </button>
              <p className="text-xs text-gray-500 mt-1">Requires account key authentication.</p>
            </div>
          )}

          {/* Container Selection */}
          {showContainerList && availableContainers.length > 0 && (
            <div>
              <label className="block text-sm font-medium mb-2">
                Select Container
              </label>
              <div className="space-y-2 max-h-48 overflow-y-auto border rounded-lg p-2 dark:border-gray-600">
                {availableContainers.map((container) => (
                  <button
                    key={container}
                    onClick={() => {
                      setContainerName(container);
                      setShowContainerList(false);
                    }}
                    className={`w-full text-left px-3 py-2 rounded hover:bg-gray-100 dark:hover:bg-gray-700 flex items-center justify-between ${
                      containerName === container ? 'bg-blue-50 dark:bg-blue-900/20' : ''
                    }`}
                  >
                    <span>{container}</span>
                    {containerName === container && <CheckCircle className="w-4 h-4 text-blue-600" />}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Manual Container Name */}
          <div>
            <label className="block text-sm font-medium mb-2">
              Container Name
              {availableContainers.length > 0 && (
                <span className="text-gray-500 font-normal ml-2">(or enter manually)</span>
              )}
            </label>
            <input
              type="text"
              value={containerName}
              onChange={(e) => setContainerName(e.target.value)}
              placeholder="mycontainer"
              className="w-full px-3 py-2 border rounded-lg dark:bg-gray-700 dark:border-gray-600"
              disabled={loading}
            />
            <p className="text-xs text-gray-500 mt-1">The blob container to mount</p>
          </div>

          {/* Custom Endpoint */}
          <div>
            <label className="block text-sm font-medium mb-2">Optional CDN / Custom Endpoint</label>
            <input
              type="text"
              value={endpointUrl}
              onChange={(e) => setEndpointUrl(e.target.value)}
              placeholder="https://cdn.contoso.com"
              className="w-full px-3 py-2 border rounded-lg dark:bg-gray-700 dark:border-gray-600"
              disabled={loading}
            />
            <p className="text-xs text-gray-500 mt-1">Overrides the default Azure blob endpoint (e.g., Azure Front Door URL).</p>
          </div>

          {/* Mount Path */}
          <div>
            <label className="block text-sm font-medium mb-2">Mount Path</label>
            <input
              type="text"
              value={mountPath}
              onChange={(e) => setMountPath(e.target.value)}
              className="w-full px-3 py-2 border rounded-lg dark:bg-gray-700 dark:border-gray-600"
              disabled={loading}
            />
            <p className="text-xs text-gray-500 mt-1">Where to mount the container on the filesystem</p>
          </div>

          {/* Prefix (Optional) */}
          <div>
            <label className="block text-sm font-medium mb-2">
              Folder Prefix
              <span className="text-gray-500 font-normal ml-2">(Optional)</span>
            </label>
            <input
              type="text"
              value={prefix}
              onChange={(e) => setPrefix(e.target.value)}
              placeholder="e.g., EmbyLibrary/Movies"
              className="w-full px-3 py-2 border rounded-lg dark:bg-gray-700 dark:border-gray-600"
              disabled={loading}
            />
            <p className="text-xs text-gray-500 mt-1">Mount only a specific folder within the container</p>
          </div>

          {/* Mount Button */}
          <button
            onClick={configureAndMount}
            disabled={
              loading ||
              !storageName ||
              !accountName ||
              !containerName ||
              (authMethod === 'key' ? !accountKey : !sasUrl)
            }
            className="w-full bg-green-600 text-white px-4 py-3 rounded-lg hover:bg-green-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
          >
            {loading ? (
              <>
                <Loader className="w-5 h-5 animate-spin" />
                Configuring & Mounting...
              </>
            ) : (
              <>
                <Plus className="w-5 h-5" />
                Configure & Mount Azure Storage
              </>
            )}
          </button>
        </div>
      </div>

      {/* Info Section */}
      <div className="mt-8 bg-blue-50 dark:bg-blue-900/20 rounded-lg p-6">
        <h3 className="font-semibold mb-3 text-blue-900 dark:text-blue-100">
          Using Azure Storage for Downloads
        </h3>
        <div className="space-y-3 text-sm text-blue-800 dark:text-blue-200">
          <div className="flex items-start gap-2">
            <CheckCircle className="w-5 h-5 mt-0.5 flex-shrink-0" />
            <div>
              <p className="font-medium">Automatic Detection</p>
              <p className="text-xs opacity-90">Mounted Azure containers automatically appear when downloading content</p>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <CheckCircle className="w-5 h-5 mt-0.5 flex-shrink-0" />
            <div>
              <p className="font-medium">High Performance</p>
              <p className="text-xs opacity-90">Optimized for large file transfers with 64MB chunks</p>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <CheckCircle className="w-5 h-5 mt-0.5 flex-shrink-0" />
            <div>
              <p className="font-medium">Cost Effective</p>
              <p className="text-xs opacity-90">Use Hot tier for active content, Cool/Archive for backups</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

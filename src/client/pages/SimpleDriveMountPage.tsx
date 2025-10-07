import React, { useState, useEffect } from 'react';
import { useAuthStore } from '../stores/auth';
import { AlertCircle, HardDrive, CheckCircle, ExternalLink, Loader, Trash2, FolderOpen } from 'lucide-react';

interface MountedDrive {
  driveName: string;
  mountPath: string;
  driveFolder?: string;
}

interface AuthSession {
  sessionId: string;
  authUrl: string;
  driveName: string;
}

export function SimpleDriveMountPage() {
  const [driveName, setDriveName] = useState('');
  const [mountPath, setMountPath] = useState('/mnt/gdrive-');
  const [driveFolder, setDriveFolder] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [authSession, setAuthSession] = useState<AuthSession | null>(null);
  const [authCode, setAuthCode] = useState('');
  const [mountedDrives, setMountedDrives] = useState<MountedDrive[]>([]);
  const [configuredDrives, setConfiguredDrives] = useState<string[]>([]);
  const [osType, setOsType] = useState<'windows' | 'mac' | 'linux'>('windows');
  const token = useAuthStore((state) => state.token);

  useEffect(() => {
    loadDrives();
  }, []);

  useEffect(() => {
    // Auto-update mount path based on drive name
    if (driveName) {
      const safeName = driveName.toLowerCase().replace(/[^a-z0-9]/g, '-');
      setMountPath(`/mnt/gdrive-${safeName}`);
    }
  }, [driveName]);

  const loadDrives = async () => {
    try {
      const response = await fetch('/api/drives/simple/list', {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      if (response.ok) {
        const data = await response.json();
        setMountedDrives(data.mounted || []);
        setConfiguredDrives(data.configured || []);
      }
    } catch (error) {
      console.error('Failed to load drives:', error);
    }
  };

  const startAuth = async () => {
    if (!driveName) {
      setMessage({ type: 'error', text: 'Please enter a drive name' });
      return;
    }

    setLoading(true);
    setMessage(null);

    try {
      const response = await fetch('/api/drives/simple/start-auth', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ driveName })
      });

      const data = await response.json();
      if (data.success) {
        setAuthSession({
          sessionId: data.sessionId,
          authUrl: data.authUrl,
          driveName
        });
        setMessage({ 
          type: 'info', 
          text: 'Opening Google sign-in page. Please sign in and authorize access, then paste the code below.' 
        });
        
        // Open auth URL in new tab
        window.open(data.authUrl, '_blank');
      } else {
        setMessage({ type: 'error', text: data.error || 'Failed to start authentication' });
      }
    } catch (error) {
      setMessage({ type: 'error', text: 'Failed to start authentication' });
    } finally {
      setLoading(false);
    }
  };

  const completeAuth = async () => {
    if (!authSession || !authCode) {
      setMessage({ type: 'error', text: 'Please enter the authorization code' });
      return;
    }

    setLoading(true);
    setMessage(null);

    try {
      const response = await fetch('/api/drives/simple/complete-auth', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          sessionId: authSession.sessionId,
          authCode: authCode.trim()
        })
      });

      const data = await response.json();
      if (data.success) {
        setMessage({ type: 'success', text: 'Authentication successful! Mounting drive...' });
        setAuthSession(null);
        setAuthCode('');
        
        // Automatically mount the drive after successful authentication using the correct remote name
        setTimeout(async () => {
          const remoteName = data.remoteName || `gdrive-${driveName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
          await mountDrive(remoteName, true); // Use the actual remote name
          loadDrives();
        }, 1000);
      } else {
        setMessage({ type: 'error', text: data.error || 'Authentication failed' });
      }
    } catch (error) {
      setMessage({ type: 'error', text: 'Failed to complete authentication' });
    } finally {
      setLoading(false);
    }
  };

  const mountDrive = async (name?: string, useOriginalName: boolean = true) => {
    const driveToMount = name || driveName;
    if (!driveToMount) {
      setMessage({ type: 'error', text: 'Please enter a drive name' });
      return;
    }

    setLoading(true);
    setMessage(null);

    try {
      // If mounting from configured list or after auth, the name already has gdrive- prefix
      // Only add prefix if it's a fresh mount from user input
      const finalDriveName = useOriginalName ? driveToMount : driveToMount;
      const finalMountPath = name 
        ? `/mnt/${name.toLowerCase().replace(/[^a-z0-9-]/g, '-')}` 
        : mountPath;
      
      const response = await fetch('/api/drives/simple/mount', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          driveName: finalDriveName,
          mountPath: finalMountPath,
          driveFolder: driveFolder || undefined
        })
      });

      const data = await response.json();
      if (data.success) {
        setMessage({ type: 'success', text: `Drive mounted successfully at ${mountPath}` });
        loadDrives();
        setDriveName('');
        setDriveFolder('');
      } else {
        setMessage({ type: 'error', text: data.error || 'Failed to mount drive' });
      }
    } catch (error) {
      setMessage({ type: 'error', text: 'Failed to mount drive' });
    } finally {
      setLoading(false);
    }
  };

  const unmountDrive = async (path: string) => {
    setLoading(true);
    setMessage(null);

    try {
      const response = await fetch('/api/drives/simple/unmount', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ mountPath: path })
      });

      const data = await response.json();
      if (data.success) {
        setMessage({ type: 'success', text: `Drive unmounted from ${path}` });
        loadDrives();
      } else {
        setMessage({ type: 'error', text: 'Failed to unmount drive' });
      }
    } catch (error) {
      setMessage({ type: 'error', text: 'Failed to unmount drive' });
    } finally {
      setLoading(false);
    }
  };

  const deleteDrive = async (driveName: string) => {
    if (!confirm(`Are you sure you want to delete the drive configuration for "${driveName}"? This will remove the drive configuration and unmount it if currently mounted.`)) {
      return;
    }

    setLoading(true);
    setMessage(null);

    try {
      const response = await fetch(`/api/drives/simple/delete/${encodeURIComponent(driveName)}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });

      const data = await response.json();
      if (response.ok && data.success) {
        setMessage({ type: 'success', text: data.message || `Drive ${driveName} has been deleted` });
        loadDrives();
      } else {
        setMessage({ type: 'error', text: data.error || 'Failed to delete drive' });
      }
    } catch (error) {
      console.error('Failed to delete drive:', error);
      setMessage({ type: 'error', text: 'Failed to delete drive configuration' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <h1 className="text-3xl font-bold mb-8">Simple Google Drive Mount</h1>
      
      <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg p-4 mb-6">
        <div className="flex items-start">
          <AlertCircle className="w-5 h-5 text-blue-600 dark:text-blue-400 mt-0.5 mr-3 flex-shrink-0" />
          <div className="text-sm text-blue-900 dark:text-blue-100">
            <p className="font-semibold mb-1">No Google Cloud setup required!</p>
            <p>Simply sign in with your Google account. We use rclone's built-in OAuth app, so you don't need to create your own Google Cloud project or deal with API keys.</p>
          </div>
        </div>
      </div>

      {/* Mounted Drives */}
      {mountedDrives.length > 0 && (
        <div className="mb-8">
          <h2 className="text-xl font-semibold mb-4">Mounted Drives</h2>
          <div className="space-y-2">
            {mountedDrives.map((drive) => (
              <div key={drive.mountPath} className="flex items-center justify-between bg-gray-50 dark:bg-gray-800 rounded-lg p-3">
                <div className="flex items-center gap-3">
                  <HardDrive className="w-5 h-5 text-green-600" />
                  <div>
                    <div className="font-medium">{drive.driveName}</div>
                    <div className="text-sm text-gray-600 dark:text-gray-400">
                      {drive.mountPath}
                      {drive.driveFolder && ` → ${drive.driveFolder}`}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => unmountDrive(drive.mountPath)}
                    disabled={loading}
                    className="p-2 text-orange-600 hover:bg-orange-50 dark:hover:bg-orange-900/20 rounded-lg transition-colors"
                    title="Unmount drive"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2m7-2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </button>
                  <button
                    onClick={() => deleteDrive(drive.driveName)}
                    disabled={loading}
                    className="p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors"
                    title="Delete drive configuration"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Configured but not mounted drives */}
      {configuredDrives.filter(d => !mountedDrives.find(m => m.driveName === d)).length > 0 && (
        <div className="mb-8">
          <h2 className="text-xl font-semibold mb-4">Configured Drives (Not Mounted)</h2>
          <div className="space-y-2">
            {configuredDrives.filter(d => !mountedDrives.find(m => m.driveName === d)).map((drive) => (
              <div key={drive} className="flex items-center justify-between bg-gray-50 dark:bg-gray-800 rounded-lg p-3">
                <div className="flex items-center gap-3">
                  <HardDrive className="w-5 h-5 text-gray-400" />
                  <div className="font-medium">{drive}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => mountDrive(drive)}
                    disabled={loading}
                    className="px-3 py-1 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors text-sm"
                  >
                    Mount
                  </button>
                  <button
                    onClick={() => deleteDrive(drive)}
                    disabled={loading}
                    className="p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors"
                    title="Delete drive configuration"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* New Drive Setup */}
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-lg p-6">
        <h2 className="text-xl font-semibold mb-6">Add New Google Drive</h2>

        {!authSession ? (
          <>
            <div className="space-y-4 mb-6">
              <div>
                <label className="block text-sm font-medium mb-2">Drive Name</label>
                <input
                  type="text"
                  value={driveName}
                  onChange={(e) => setDriveName(e.target.value)}
                  placeholder="e.g., personal, work, media"
                  className="w-full px-3 py-2 border rounded-lg dark:bg-gray-700 dark:border-gray-600"
                  disabled={loading}
                />
                <p className="text-xs text-gray-500 mt-1">A friendly name for this Google Drive</p>
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">Mount Path</label>
                <input
                  type="text"
                  value={mountPath}
                  onChange={(e) => setMountPath(e.target.value)}
                  className="w-full px-3 py-2 border rounded-lg dark:bg-gray-700 dark:border-gray-600"
                  disabled={loading}
                />
                <p className="text-xs text-gray-500 mt-1">Where to mount the drive on the filesystem</p>
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">
                  Google Drive Folder 
                  <span className="text-gray-500 font-normal ml-2">(Optional)</span>
                </label>
                <div className="flex gap-2">
                  <FolderOpen className="w-5 h-5 text-gray-400 mt-2" />
                  <div className="flex-1">
                    <input
                      type="text"
                      value={driveFolder}
                      onChange={(e) => setDriveFolder(e.target.value)}
                      placeholder="e.g., EmbyLibrary/Movies"
                      className="w-full px-3 py-2 border rounded-lg dark:bg-gray-700 dark:border-gray-600"
                      disabled={loading}
                    />
                    <p className="text-xs text-gray-500 mt-1">Mount only a specific folder instead of entire drive</p>
                  </div>
                </div>
              </div>
            </div>

            <button
              onClick={startAuth}
              disabled={loading || !driveName}
              className="w-full bg-blue-600 text-white px-4 py-3 rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {loading ? (
                <Loader className="w-5 h-5 animate-spin" />
              ) : (
                <>
                  <ExternalLink className="w-5 h-5" />
                  Sign in with Google
                </>
              )}
            </button>
          </>
        ) : (
          <div className="space-y-4">
            <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg p-4">
              <p className="text-sm font-medium mb-3 text-blue-900 dark:text-blue-100">Complete Google Drive Authentication</p>
              <div className="space-y-3 text-sm text-gray-700 dark:text-gray-300">
                {authSession.authUrl.includes('rclone authorize') ? (
                  <>
                    <div className="mb-4">
                      <p className="font-medium text-blue-800 dark:text-blue-200 mb-2">Choose your operating system:</p>
                      <div className="flex gap-2">
                        <button 
                          onClick={() => setOsType('windows')}
                          className={`px-3 py-1 rounded ${osType === 'windows' ? 'bg-blue-600 text-white' : 'bg-gray-200 dark:bg-gray-700'}`}
                        >
                          Windows
                        </button>
                        <button 
                          onClick={() => setOsType('mac')}
                          className={`px-3 py-1 rounded ${osType === 'mac' ? 'bg-blue-600 text-white' : 'bg-gray-200 dark:bg-gray-700'}`}
                        >
                          Mac
                        </button>
                        <button 
                          onClick={() => setOsType('linux')}
                          className={`px-3 py-1 rounded ${osType === 'linux' ? 'bg-blue-600 text-white' : 'bg-gray-200 dark:bg-gray-700'}`}
                        >
                          Linux
                        </button>
                      </div>
                    </div>

                    {osType === 'windows' && (
                      <>
                        <p className="font-medium text-blue-800 dark:text-blue-200">Windows Instructions:</p>
                        
                        {/* Windows Instructions */}
                        <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg p-3 mb-4">
                          <p className="font-medium text-blue-800 dark:text-blue-200 mb-2">🎯 Windows Quick Setup:</p>
                          <ol className="list-decimal list-inside space-y-2 ml-2 mt-3">
                            <li><strong>Download rclone for Windows:</strong>
                              <div className="mt-1 ml-4">
                                <a href="https://downloads.rclone.org/rclone-current-windows-amd64.zip" target="_blank" className="text-blue-600 underline">
                                  Download rclone (64-bit)
                                </a>
                              </div>
                            </li>
                            <li><strong>Extract the ZIP file</strong> to a folder (e.g., C:\rclone)</li>
                            <li><strong>Open Command Prompt or PowerShell</strong>
                              <div className="mt-1 ml-4 text-xs text-gray-600">
                                Press Win+R, type "cmd" or "powershell", press Enter
                              </div>
                            </li>
                            <li><strong>Navigate to the rclone folder:</strong>
                              <div className="mt-1 p-2 bg-gray-900 text-green-400 rounded font-mono text-xs overflow-x-auto">
                                cd C:\rclone
                              </div>
                            </li>
                            <li><strong>Run this command:</strong>
                              <div className="mt-1 p-2 bg-gray-900 text-green-400 rounded font-mono text-xs overflow-x-auto">
                                .\rclone.exe authorize "drive"
                              </div>
                            </li>
                            <li><strong>Your browser will open</strong> - sign in with your Google account</li>
                            <li><strong>Copy the ENTIRE JSON output</strong> that starts with:
                              <div className="mt-1 p-2 bg-gray-100 dark:bg-gray-800 rounded text-xs">
                                <code className="font-mono">{`{"access_token":"ya29...`}</code>
                              </div>
                            </li>
                            <li><strong>Paste the JSON token below</strong></li>
                          </ol>
                        </div>
                      </>
                    )}

                    {osType === 'mac' && (
                      <>
                        <p className="font-medium text-blue-800 dark:text-blue-200">Mac Instructions:</p>
                        <ol className="list-decimal list-inside space-y-2 ml-2">
                          <li><strong>Install rclone using Homebrew:</strong>
                            <div className="mt-1 p-2 bg-gray-900 text-green-400 rounded font-mono text-xs overflow-x-auto">
                              brew install rclone
                            </div>
                            <div className="mt-1 ml-4 text-xs">
                              Or download from <a href="https://rclone.org/downloads/" target="_blank" className="text-blue-600 underline">rclone.org</a>
                            </div>
                          </li>
                          <li><strong>Open Terminal</strong> (Cmd+Space, type "Terminal")</li>
                          <li><strong>Run this command:</strong>
                            <div className="mt-1 p-2 bg-gray-900 text-green-400 rounded font-mono text-xs overflow-x-auto">
                              rclone authorize "drive"
                            </div>
                          </li>
                          <li><strong>Your browser will open</strong> - sign in with Google</li>
                          <li><strong>Copy the entire JSON output</strong> from Terminal</li>
                          <li><strong>Paste the JSON token below</strong></li>
                        </ol>
                      </>
                    )}

                    {osType === 'linux' && (
                      <>
                        <p className="font-medium text-blue-800 dark:text-blue-200">Linux Instructions:</p>
                        <ol className="list-decimal list-inside space-y-2 ml-2">
                          <li><strong>Install rclone:</strong>
                            <div className="mt-1 p-2 bg-gray-900 text-green-400 rounded font-mono text-xs overflow-x-auto">
                              curl https://rclone.org/install.sh | sudo bash
                            </div>
                          </li>
                          <li><strong>Run this command:</strong>
                            <div className="mt-1 p-2 bg-gray-900 text-green-400 rounded font-mono text-xs overflow-x-auto">
                              rclone authorize "drive"
                            </div>
                          </li>
                          <li><strong>Your browser will open</strong> - sign in with Google</li>
                          <li><strong>Copy the entire JSON output</strong> from terminal</li>
                          <li><strong>Paste the JSON token below</strong></li>
                        </ol>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <p>1. Click the link below to sign in with Google</p>
                    <p>2. Authorize rclone to access your Google Drive</p>
                    <p>3. Copy the authorization code and paste it below</p>
                    <a href={authSession.authUrl} target="_blank" className="inline-block mt-2 text-blue-600 underline hover:text-blue-800">
                      Open Google Authentication
                    </a>
                  </>
                )}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium mb-2">
                {authSession.authUrl.includes('rclone authorize') ? 'Authorization Token (JSON)' : 'Authorization Code'}
              </label>
              <textarea
                value={authCode}
                onChange={(e) => setAuthCode(e.target.value)}
                placeholder={authSession.authUrl.includes('rclone authorize') 
                  ? 'Paste the complete JSON token here (starts with {"access_token":...)'
                  : 'Paste the authorization code here'
                }
                className="w-full px-3 py-2 border rounded-lg dark:bg-gray-700 dark:border-gray-600 font-mono text-xs"
                disabled={loading}
                rows={6}
              />
            </div>

            <div className="flex gap-3">
              <button
                onClick={completeAuth}
                disabled={loading || !authCode}
                className="flex-1 bg-green-600 text-white px-4 py-2 rounded-lg hover:bg-green-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? 'Completing...' : 'Complete Setup'}
              </button>
              <button
                onClick={() => {
                  setAuthSession(null);
                  setAuthCode('');
                }}
                disabled={loading}
                className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {message && (
          <div className={`mt-6 p-4 rounded-lg flex items-start gap-3 ${
            message.type === 'success' ? 'bg-green-50 dark:bg-green-900/20 text-green-800 dark:text-green-200' :
            message.type === 'error' ? 'bg-red-50 dark:bg-red-900/20 text-red-800 dark:text-red-200' :
            'bg-blue-50 dark:bg-blue-900/20 text-blue-800 dark:text-blue-200'
          }`}>
            {message.type === 'success' && <CheckCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />}
            {message.type === 'error' && <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />}
            {message.type === 'info' && <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />}
            <span className="text-sm">{message.text}</span>
          </div>
        )}
      </div>

      {/* How Drives Work with Downloads */}
      <div className="mt-8 bg-green-50 dark:bg-green-900/20 rounded-lg p-6">
        <h3 className="font-semibold mb-3 text-green-900 dark:text-green-100">
          Using Google Drive for Downloads
        </h3>
        <div className="space-y-3 text-sm text-green-800 dark:text-green-200">
          <div className="flex items-start gap-2">
            <CheckCircle className="w-5 h-5 mt-0.5 flex-shrink-0" />
            <div>
              <p className="font-medium">Automatic Detection</p>
              <p className="text-xs opacity-90">Mounted drives automatically appear in the download selector when downloading content from Emby 1</p>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <CheckCircle className="w-5 h-5 mt-0.5 flex-shrink-0" />
            <div>
              <p className="font-medium">Organized Storage</p>
              <p className="text-xs opacity-90">Content is organized by show name and season (e.g., /ShowName/Season 1/)</p>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <CheckCircle className="w-5 h-5 mt-0.5 flex-shrink-0" />
            <div>
              <p className="font-medium">Multiple Drives</p>
              <p className="text-xs opacity-90">Mount multiple Google accounts for different content types (Movies, TV Shows, etc.)</p>
            </div>
          </div>
        </div>
      </div>

      {/* Instructions */}
      <div className="mt-6 bg-gray-50 dark:bg-gray-800 rounded-lg p-6">
        <h3 className="font-semibold mb-3">Quick Setup Guide:</h3>
        <ol className="space-y-2 text-sm text-gray-700 dark:text-gray-300">
          <li>1. Enter a name for your Google Drive (e.g., "movies", "tv-shows")</li>
          <li>2. Click "Sign in with Google" - a new tab will open</li>
          <li>3. Sign in to your Google account and authorize rclone</li>
          <li>4. Copy the authorization code provided by Google</li>
          <li>5. Paste it here and click "Complete Setup"</li>
          <li>6. Mount the drive - it will now appear in download options!</li>
        </ol>
        <p className="text-xs text-gray-500 mt-4">
          No Google Cloud setup needed. We use rclone's official OAuth app for simplified authentication.
        </p>
      </div>
    </div>
  );
}

export default SimpleDriveMountPage;
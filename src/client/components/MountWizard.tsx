import React, { useState, useEffect } from 'react';
import {
  Cloud,
  HardDrive,
  Database,
  X,
  ChevronRight,
  CheckCircle,
  AlertCircle,
  Loader2,
  Info,
  Key,
  Globe,
  Server
} from 'lucide-react';

interface MountWizardProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

type StorageType = 'google' | 's3' | 'azure' | 'smb' | null;
type S3Provider = 'AWS' | 'Wasabi' | 'Backblaze' | 'Other';

type RemoteInfo = {
  name: string;
  type: string;
};

const MountWizard: React.FC<MountWizardProps> = ({ isOpen, onClose, onSuccess }) => {
  const [step, setStep] = useState(1);
  const [storageType, setStorageType] = useState<StorageType>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  // Form data
  const [driveName, setDriveName] = useState('');
  const [useDefaultGoogleAuth, setUseDefaultGoogleAuth] = useState(true);
  const [useTokenAuth, setUseTokenAuth] = useState(false);
  const [googleToken, setGoogleToken] = useState('');
  const [showInstructions, setShowInstructions] = useState(false);
  const [googleClientId, setGoogleClientId] = useState('');
  const [googleClientSecret, setGoogleClientSecret] = useState('');
  
  const [s3Provider, setS3Provider] = useState<S3Provider>('AWS');
  const [s3AccessKey, setS3AccessKey] = useState('');
  const [s3SecretKey, setS3SecretKey] = useState('');
  const [s3Endpoint, setS3Endpoint] = useState('');
  const [s3Bucket, setS3Bucket] = useState('');
  
  const [azureAccountName, setAzureAccountName] = useState('');
  const [azureAccountKey, setAzureAccountKey] = useState('');
  const [azureContainer, setAzureContainer] = useState('');
  
  const [smbShare, setSmbShare] = useState('');
  const [smbUsername, setSmbUsername] = useState('');
  const [smbPassword, setSmbPassword] = useState('');
  const [smbDomain, setSmbDomain] = useState('');
  
  // Existing remotes
  const [existingRemotes, setExistingRemotes] = useState<Array<{name: string, type: string}>>([]);
  const [useExistingRemote, setUseExistingRemote] = useState(false);
  const [selectedRemote, setSelectedRemote] = useState('');

  // Load existing remotes when wizard opens
  useEffect(() => {
    if (isOpen && storageType === 'google') {
      loadExistingRemotes();
    }
  }, [isOpen, storageType]);
  
  const loadExistingRemotes = async () => {
    try {
      const response = await fetch('/api/mount-wizard/remotes', {
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });
      if (response.ok) {
        const remotes: RemoteInfo[] = await response.json();
        // Filter for Google Drive remotes
        const googleRemotes = remotes.filter((remote) =>
          remote.type === 'drive' || remote.name.includes('gdrive') || remote.name.includes('test')
        );
        setExistingRemotes(googleRemotes);
        if (googleRemotes.length > 0) {
          setUseExistingRemote(true);
          setSelectedRemote(googleRemotes[0].name);
        }
      }
    } catch (error) {
      console.error('Failed to load remotes:', error);
    }
  };
  
  const resetForm = () => {
    setStep(1);
    setStorageType(null);
    setDriveName('');
    setError(null);
    setSuccess(false);
    setUseDefaultGoogleAuth(true);
    setUseTokenAuth(false);
    setGoogleToken('');
    setGoogleClientId('');
    setGoogleClientSecret('');
    setS3Provider('AWS');
    setS3AccessKey('');
    setS3SecretKey('');
    setS3Endpoint('');
    setS3Bucket('');
    setAzureAccountName('');
    setAzureAccountKey('');
    setAzureContainer('');
    setSmbShare('');
    setSmbUsername('');
    setSmbPassword('');
    setSmbDomain('');
    setUseExistingRemote(false);
    setSelectedRemote('');
    setExistingRemotes([]);
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  const handleStorageTypeSelect = (type: StorageType) => {
    setStorageType(type);
    setStep(2);
    setError(null);
  };

  const validateStep2 = (): boolean => {
    if (!driveName.trim()) {
      setError('Please enter a name for your drive');
      return false;
    }
    
    if (!/^[a-zA-Z0-9-_ ]+$/.test(driveName)) {
      setError('Drive name can only contain letters, numbers, hyphens, underscores, and spaces');
      return false;
    }

    return true;
  };

  const validateStep3 = (): boolean => {
    switch (storageType) {
      case 'google':
        if (useTokenAuth) {
          if (!googleToken.trim()) {
            setError('Please paste the authorization token');
            return false;
          }
        } else if (!useExistingRemote && !useDefaultGoogleAuth) {
          if (!googleClientId.trim() || !googleClientSecret.trim()) {
            setError('Please provide both Client ID and Client Secret');
            return false;
          }
        }
        return true;
        
      case 's3':
        if (!s3AccessKey.trim() || !s3SecretKey.trim() || !s3Bucket.trim()) {
          setError('Please fill in all required fields');
          return false;
        }
        if (s3Provider === 'Other' && !s3Endpoint.trim()) {
          setError('Please provide the endpoint URL for your S3-compatible storage');
          return false;
        }
        return true;
        
      case 'azure':
        if (!azureAccountName.trim() || !azureAccountKey.trim() || !azureContainer.trim()) {
          setError('Please fill in all required fields');
          return false;
        }
        return true;
        
      case 'smb':
        if (!smbShare.trim()) {
          setError('Please provide the network share path (e.g., //server/share)');
          return false;
        }
        return true;
        
      default:
        return false;
    }
  };

  const handleNext = () => {
    setError(null);
    
    if (step === 2) {
      if (!validateStep2()) return;
      setStep(3);
    } else if (step === 3) {
      if (!validateStep3()) return;
      mountDrive();
    }
  };

  const mountDrive = async () => {
    setIsLoading(true);
    setError(null);

    try {
      let endpoint = '/api/mount-wizard';
      let payload: Record<string, unknown> = { name: driveName };

      switch (storageType) {
        case 'google':
          endpoint += '/google';
          payload = {
            ...payload,
            useExisting: useExistingRemote,
            existingRemote: useExistingRemote ? selectedRemote : undefined,
            useDefaultCredentials: useDefaultGoogleAuth && !useTokenAuth,
            useTokenAuth: useTokenAuth,
            token: useTokenAuth ? googleToken : undefined,
            clientId: (!useDefaultGoogleAuth && !useTokenAuth) ? googleClientId : undefined,
            clientSecret: (!useDefaultGoogleAuth && !useTokenAuth) ? googleClientSecret : undefined
          };
          break;
          
        case 's3':
          endpoint += '/s3';
          payload = {
            ...payload,
            provider: s3Provider,
            accessKey: s3AccessKey,
            secretKey: s3SecretKey,
            endpoint: s3Provider === 'Other' ? s3Endpoint : undefined,
            bucket: s3Bucket
          };
          break;
          
        case 'azure':
          endpoint += '/azure';
          payload = {
            ...payload,
            accountName: azureAccountName,
            accountKey: azureAccountKey,
            container: azureContainer
          };
          break;
          
        case 'smb':
          endpoint += '/smb';
          payload = {
            ...payload,
            share: smbShare,
            username: smbUsername,
            password: smbPassword,
            domain: smbDomain
          };
          break;
      }

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify(payload)
      });

      const result = await response.json();

      if (result.success) {
        setSuccess(true);
        setStep(4);
        setTimeout(() => {
          onSuccess();
          handleClose();
        }, 2000);
      } else {
        setError(result.message || 'Failed to mount drive');
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'An unexpected error occurred';
      setError(message);
    } finally {
      setIsLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-hidden">
        {/* Header */}
        <div className="bg-gradient-to-r from-blue-600 to-purple-600 text-white p-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-2xl font-bold">Mount Drive Wizard</h2>
              <p className="text-blue-100 mt-1">
                {step === 1 && 'Select your storage type'}
                {step === 2 && 'Name your drive'}
                {step === 3 && 'Configure connection'}
                {step === 4 && 'Success!'}
              </p>
            </div>
            <button
              onClick={handleClose}
              className="p-2 hover:bg-white/20 rounded-lg transition-colors"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          
          {/* Progress indicator */}
          <div className="flex items-center gap-2 mt-4">
            {[1, 2, 3, 4].map((s) => (
              <div
                key={s}
                className={`h-2 flex-1 rounded-full transition-colors ${
                  s <= step ? 'bg-white' : 'bg-white/30'
                }`}
              />
            ))}
          </div>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto max-h-[60vh]">
          {/* Step 1: Select Storage Type */}
          {step === 1 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                <button
                  onClick={() => handleStorageTypeSelect('google')}
                  className="p-6 border-2 border-gray-200 rounded-xl hover:border-blue-500 hover:bg-blue-50 transition-all group"
                >
                  <Cloud className="h-12 w-12 text-blue-500 mx-auto mb-3" />
                  <h3 className="font-semibold text-gray-900">Google Drive</h3>
                  <p className="text-sm text-gray-500 mt-2">
                    Connect your Google Drive storage
                  </p>
                </button>

                <button
                  onClick={() => handleStorageTypeSelect('s3')}
                  className="p-6 border-2 border-gray-200 rounded-xl hover:border-green-500 hover:bg-green-50 transition-all group"
                >
                  <Database className="h-12 w-12 text-green-500 mx-auto mb-3" />
                  <h3 className="font-semibold text-gray-900">S3 Storage</h3>
                  <p className="text-sm text-gray-500 mt-2">
                    AWS, Wasabi, Backblaze, etc.
                  </p>
                </button>

                <button
                  onClick={() => handleStorageTypeSelect('azure')}
                  className="p-6 border-2 border-gray-200 rounded-xl hover:border-purple-500 hover:bg-purple-50 transition-all group"
                >
                  <Server className="h-12 w-12 text-purple-500 mx-auto mb-3" />
                  <h3 className="font-semibold text-gray-900">Azure Storage</h3>
                  <p className="text-sm text-gray-500 mt-2">
                    Microsoft Azure Blob Storage
                  </p>
                </button>

                <button
                  onClick={() => handleStorageTypeSelect('smb')}
                  className="p-6 border-2 border-gray-200 rounded-xl hover:border-orange-500 hover:bg-orange-50 transition-all group"
                >
                  <HardDrive className="h-12 w-12 text-orange-500 mx-auto mb-3" />
                  <h3 className="font-semibold text-gray-900">Network Share</h3>
                  <p className="text-sm text-gray-500 mt-2">
                    SMB/CIFS network drives
                  </p>
                </button>
              </div>

              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                <div className="flex gap-3">
                  <Info className="h-5 w-5 text-blue-600 flex-shrink-0 mt-0.5" />
                  <div className="text-sm text-blue-900">
                    <p className="font-semibold mb-1">Quick Setup</p>
                    <p>This wizard will guide you through mounting your cloud storage in just a few simple steps. No technical knowledge required!</p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Step 2: Name Your Drive */}
          {step === 2 && (
            <div className="space-y-6">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Drive Name
                </label>
                <input
                  type="text"
                  value={driveName}
                  onChange={(e) => setDriveName(e.target.value)}
                  placeholder={
                    storageType === 'google' ? 'My Google Drive' :
                    storageType === 's3' ? 'My S3 Bucket' :
                    'My Azure Storage'
                  }
                  className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  autoFocus
                />
                <p className="text-xs text-gray-500 mt-2">
                  Choose a friendly name to identify this drive
                </p>
              </div>

              {storageType === 'google' && (
                <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4">
                  <div className="flex gap-3">
                    <Info className="h-5 w-5 text-yellow-600 flex-shrink-0 mt-0.5" />
                    <div className="text-sm text-yellow-900">
                      <p className="font-semibold mb-1">Google Drive Setup</p>
                      <p>In the next step, you can choose to use simplified authentication (recommended) or provide your own OAuth credentials.</p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Step 3: Configure Connection */}
          {step === 3 && (
            <div className="space-y-6">
              {/* Google Drive Configuration */}
              {storageType === 'google' && (
                <>
                  {/* Check for existing remotes first */}
                  {existingRemotes.length > 0 && (
                    <div className="mb-6">
                      <div className="bg-green-50 border border-green-200 rounded-lg p-4 mb-4">
                        <div className="flex gap-3">
                          <CheckCircle className="h-5 w-5 text-green-600 flex-shrink-0 mt-0.5" />
                          <div className="text-sm text-green-900">
                            <p className="font-semibold mb-1">Existing Google Drive Found!</p>
                            <p>We found configured Google Drive remotes. You can use one of these for instant setup.</p>
                          </div>
                        </div>
                      </div>
                      
                      <div className="space-y-4">
                        <div className="flex items-center justify-between p-4 bg-blue-50 border-2 border-blue-300 rounded-lg">
                          <div className="flex items-center gap-3">
                            <input
                              type="radio"
                              id="use-existing"
                              checked={useExistingRemote}
                              onChange={() => setUseExistingRemote(true)}
                              className="h-4 w-4 text-blue-600"
                            />
                            <label htmlFor="use-existing" className="cursor-pointer flex-1">
                              <div className="font-medium text-gray-900">Use Existing Remote (Instant)</div>
                              <div className="text-sm text-gray-600 mt-1">
                                <select
                                  value={selectedRemote}
                                  onChange={(e) => setSelectedRemote(e.target.value)}
                                  disabled={!useExistingRemote}
                                  className="mt-2 w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
                                >
                                  {existingRemotes.map(remote => (
                                    <option key={remote.name} value={remote.name}>
                                      {remote.name} ({remote.type})
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </label>
                          </div>
                        </div>
                        
                        <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                          <div className="flex items-center gap-3">
                            <input
                              type="radio"
                              id="create-new"
                              checked={!useExistingRemote}
                              onChange={() => setUseExistingRemote(false)}
                              className="h-4 w-4 text-blue-600"
                            />
                            <label htmlFor="create-new" className="cursor-pointer">
                              <div className="font-medium text-gray-900">Create New Configuration</div>
                              <div className="text-sm text-gray-500">Set up a new Google Drive connection</div>
                            </label>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                  
                  {/* Show authentication options when not using existing remote */}
                  {!useExistingRemote && (
                    <div className="mb-6">
                      <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-4">
                        <div className="flex gap-3">
                          <Info className="h-5 w-5 text-blue-600 flex-shrink-0 mt-0.5" />
                          <div className="text-sm text-blue-900">
                            <p className="font-semibold mb-1">Choose Authentication Method</p>
                            <p>Select how you want to authenticate with Google Drive.</p>
                          </div>
                        </div>
                      </div>
                      
                      <div className="space-y-4">
                        {/* Token Authentication Option */}
                        <div className="flex items-center justify-between p-4 bg-green-50 border-2 border-green-300 rounded-lg">
                          <div className="flex items-center gap-3">
                            <input
                              type="radio"
                              id="use-token"
                              checked={useTokenAuth}
                              onChange={() => {
                                setUseTokenAuth(true);
                                setUseDefaultGoogleAuth(false);
                              }}
                              className="h-4 w-4 text-green-600"
                            />
                            <label htmlFor="use-token" className="cursor-pointer flex-1">
                              <div className="font-medium text-gray-900">Token Authentication (Easiest)</div>
                              <div className="text-sm text-gray-600 mt-1">
                                Run a command, get a token, paste it here
                              </div>
                            </label>
                          </div>
                        </div>
                        
                        {/* Simple Setup Option */}
                        <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                          <div className="flex items-center gap-3">
                            <input
                              type="radio"
                              id="default-auth"
                              checked={useDefaultGoogleAuth && !useTokenAuth}
                              onChange={() => {
                                setUseDefaultGoogleAuth(true);
                                setUseTokenAuth(false);
                              }}
                              className="h-4 w-4 text-blue-600"
                            />
                            <label htmlFor="default-auth" className="cursor-pointer">
                              <div className="font-medium text-gray-900">Simple Setup</div>
                              <div className="text-sm text-gray-500">Use rclone's built-in authentication</div>
                            </label>
                          </div>
                        </div>
                        
                        {/* Custom OAuth Option */}
                        <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                          <div className="flex items-center gap-3">
                            <input
                              type="radio"
                              id="custom-auth"
                              checked={!useDefaultGoogleAuth && !useTokenAuth}
                              onChange={() => {
                                setUseDefaultGoogleAuth(false);
                                setUseTokenAuth(false);
                              }}
                              className="h-4 w-4 text-blue-600"
                            />
                            <label htmlFor="custom-auth" className="cursor-pointer">
                              <div className="font-medium text-gray-900">Custom OAuth</div>
                              <div className="text-sm text-gray-500">Use your own Google Cloud credentials</div>
                            </label>
                          </div>
                        </div>
                        
                        {useTokenAuth && (
                          <div className="p-4 bg-gray-50 rounded-lg space-y-4">
                            <div>
                              <div className="flex justify-between items-center mb-2">
                                <label className="block text-sm font-medium text-gray-700">
                                  Step 1: Get Your Token
                                </label>
                                <button
                                  type="button"
                                  onClick={() => setShowInstructions(!showInstructions)}
                                  className="text-sm text-blue-600 hover:text-blue-700"
                                >
                                  {showInstructions ? 'Hide' : 'Show'} Instructions
                                </button>
                              </div>
                              
                              {showInstructions && (
                                <div className="bg-white p-3 rounded border border-gray-200 mb-4">
                                  <ol className="text-sm space-y-2 text-gray-700">
                                    <li>1. Open a terminal on your computer</li>
                                    <li>2. Run: <code className="bg-gray-100 px-2 py-1 rounded">rclone authorize "drive"</code></li>
                                    <li>3. Your browser will open - sign in with Google</li>
                                    <li>4. Authorize rclone to access your Google Drive</li>
                                    <li>5. Go back to the terminal</li>
                                    <li>6. Copy the JSON token that appears (everything between the curly braces)</li>
                                  </ol>
                                </div>
                              )}
                            </div>
                            
                            <div>
                              <label className="block text-sm font-medium text-gray-700 mb-2">
                                Step 2: Paste Your Token
                              </label>
                              <textarea
                                value={googleToken}
                                onChange={(e) => setGoogleToken(e.target.value)}
                                placeholder='{"access_token":"ya29...","token_type":"Bearer","refresh_token":"1//...","expiry":"..."}'
                                className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 h-32 font-mono text-xs"
                              />
                              <p className="text-xs text-gray-500 mt-1">
                                Paste the entire JSON token from the terminal
                              </p>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                  
                  {/* Show Custom OAuth fields */}
                  {!useExistingRemote && !useTokenAuth && !useDefaultGoogleAuth && (
                    <div className="space-y-4 p-4 bg-gray-50 rounded-lg">
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-2">
                          Client ID
                        </label>
                        <input
                          type="text"
                          value={googleClientId}
                          onChange={(e) => setGoogleClientId(e.target.value)}
                          placeholder="Your Google OAuth Client ID"
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-2">
                          Client Secret
                        </label>
                        <input
                          type="password"
                          value={googleClientSecret}
                          onChange={(e) => setGoogleClientSecret(e.target.value)}
                          placeholder="Your Google OAuth Client Secret"
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* S3 Configuration */}
              {storageType === 's3' && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      S3 Provider
                    </label>
                    <select
                      value={s3Provider}
                      onChange={(e) => setS3Provider(e.target.value as S3Provider)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="AWS">Amazon S3</option>
                      <option value="Wasabi">Wasabi</option>
                      <option value="Backblaze">Backblaze B2</option>
                      <option value="Other">Other S3-Compatible</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        <Key className="inline h-4 w-4 mr-1" />
                        Access Key
                      </label>
                      <input
                        type="text"
                        value={s3AccessKey}
                        onChange={(e) => setS3AccessKey(e.target.value)}
                        placeholder="Access Key ID"
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        <Key className="inline h-4 w-4 mr-1" />
                        Secret Key
                      </label>
                      <input
                        type="password"
                        value={s3SecretKey}
                        onChange={(e) => setS3SecretKey(e.target.value)}
                        placeholder="Secret Access Key"
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>

                  {s3Provider === 'Other' && (
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        <Globe className="inline h-4 w-4 mr-1" />
                        Endpoint URL
                      </label>
                      <input
                        type="text"
                        value={s3Endpoint}
                        onChange={(e) => setS3Endpoint(e.target.value)}
                        placeholder="https://s3.example.com"
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Bucket Name
                    </label>
                    <input
                      type="text"
                      value={s3Bucket}
                      onChange={(e) => setS3Bucket(e.target.value)}
                      placeholder="my-bucket-name"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>
              )}

              {/* Azure Configuration */}
              {storageType === 'azure' && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Storage Account Name
                    </label>
                    <input
                      type="text"
                      value={azureAccountName}
                      onChange={(e) => setAzureAccountName(e.target.value)}
                      placeholder="mystorageaccount"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      <Key className="inline h-4 w-4 mr-1" />
                      Account Key
                    </label>
                    <input
                      type="password"
                      value={azureAccountKey}
                      onChange={(e) => setAzureAccountKey(e.target.value)}
                      placeholder="Your storage account key"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Container Name
                    </label>
                    <input
                      type="text"
                      value={azureContainer}
                      onChange={(e) => setAzureContainer(e.target.value)}
                      placeholder="my-container"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>
              )}

              {/* SMB/CIFS Configuration */}
              {storageType === 'smb' && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Network Share Path *
                    </label>
                    <input
                      type="text"
                      value={smbShare}
                      onChange={(e) => setSmbShare(e.target.value)}
                      placeholder="//embyconnect.openweb.direct/RealityTV"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-orange-500"
                    />
                    <p className="text-sm text-gray-500 mt-1">
                      Enter the full UNC path to your network share (e.g., //server/sharename)
                    </p>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Username (Optional)
                    </label>
                    <input
                      type="text"
                      value={smbUsername}
                      onChange={(e) => setSmbUsername(e.target.value)}
                      placeholder="domain\\username or username"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-orange-500"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      <Key className="inline h-4 w-4 mr-1" />
                      Password (Optional)
                    </label>
                    <input
                      type="password"
                      value={smbPassword}
                      onChange={(e) => setSmbPassword(e.target.value)}
                      placeholder="Your password"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-orange-500"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Domain (Optional)
                    </label>
                    <input
                      type="text"
                      value={smbDomain}
                      onChange={(e) => setSmbDomain(e.target.value)}
                      placeholder="WORKGROUP"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-orange-500"
                    />
                  </div>
                  <div className="bg-orange-50 border border-orange-200 rounded-lg p-4">
                    <div className="flex gap-3">
                      <Info className="h-5 w-5 text-orange-600 flex-shrink-0 mt-0.5" />
                      <div className="text-sm text-orange-900">
                        <p className="font-semibold mb-1">Authentication</p>
                        <p>For anonymous/guest access, leave username and password empty. For domain authentication, use domain\\username format.</p>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Step 4: Success */}
          {step === 4 && success && (
            <div className="text-center py-8">
              <CheckCircle className="h-16 w-16 text-green-500 mx-auto mb-4" />
              <h3 className="text-xl font-semibold text-gray-900 mb-2">
                Drive Mounted Successfully!
              </h3>
              <p className="text-gray-600">
                Your {storageType === 'google' ? 'Google Drive' : storageType === 's3' ? 'S3 Storage' : storageType === 'azure' ? 'Azure Storage' : 'Network Share'} "{driveName}" is now available in the File Explorer.
              </p>
            </div>
          )}

          {/* Error Display */}
          {error && (
            <div className="mt-4 p-4 bg-red-50 border border-red-200 rounded-lg">
              <div className="flex gap-3">
                <AlertCircle className="h-5 w-5 text-red-600 flex-shrink-0 mt-0.5" />
                <div className="text-sm text-red-900">{error}</div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-gray-200 p-6">
          <div className="flex justify-between">
            <button
              onClick={step === 1 ? handleClose : () => setStep(step - 1)}
              className="px-6 py-2 text-gray-600 hover:text-gray-900 transition-colors"
              disabled={isLoading || step === 4}
            >
              {step === 1 ? 'Cancel' : 'Back'}
            </button>
            
            {step < 4 && (
              <button
                onClick={handleNext}
                disabled={isLoading || (step === 1 && !storageType)}
                className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Mounting...
                  </>
                ) : (
                  <>
                    {step === 3 ? 'Mount Drive' : 'Next'}
                    <ChevronRight className="h-4 w-4" />
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default MountWizard;

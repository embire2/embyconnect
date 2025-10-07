import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  HardDrive, 
  Upload, 
  Key, 
  Link2, 
  AlertCircle, 
  Check, 
  Loader2,
  FileText,
  ExternalLink,
  Copy,
  Info
} from 'lucide-react';

const GoogleDriveSetup: React.FC = () => {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<'service' | 'oauth' | 'token'>('service');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  
  // Service Account state
  const [serviceAccountFile, setServiceAccountFile] = useState<File | null>(null);
  
  // OAuth state
  const [email, setEmail] = useState('ceo@openweb.email');
  const [authUrl, setAuthUrl] = useState('');
  const [authCode, setAuthCode] = useState('');
  const [oauthStep, setOauthStep] = useState<'email' | 'auth' | 'code'>('email');
  
  // Token state
  const [token, setToken] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');

  const handleServiceAccountUpload = async () => {
    if (!serviceAccountFile) {
      setMessage({ type: 'error', text: 'Please select a service account file' });
      return;
    }

    setLoading(true);
    setMessage(null);

    try {
      // Upload file
      const formData = new FormData();
      formData.append('file', serviceAccountFile);
      
      const uploadResponse = await fetch('/api/upload/service-account', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: formData
      });

      if (!uploadResponse.ok) throw new Error('Failed to upload file');
      
      const { filePath } = await uploadResponse.json();

      // Setup with service account
      const response = await fetch('/api/drives/gdrive/setup-service-account', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify({ serviceAccountPath: filePath })
      });

      const data = await response.json();
      
      if (data.success) {
        setMessage({ type: 'success', text: 'Google Drive configured successfully!' });
        await mountDrive();
      } else {
        throw new Error('Setup failed');
      }
    } catch (error) {
      setMessage({ type: 'error', text: `Failed to setup: ${error.message}` });
    } finally {
      setLoading(false);
    }
  };

  const handleOAuthSetup = async () => {
    setLoading(true);
    setMessage(null);

    try {
      const response = await fetch('/api/drives/gdrive/setup-oauth', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify({ email })
      });

      const data = await response.json();
      
      if (data.authUrl) {
        setAuthUrl(data.authUrl);
        setOauthStep('auth');
        setMessage({ type: 'info', text: 'Please visit the URL to authenticate with Google' });
      } else {
        throw new Error(data.message || 'Failed to get auth URL');
      }
    } catch (error) {
      setMessage({ type: 'error', text: `Failed to start OAuth: ${error.message}` });
    } finally {
      setLoading(false);
    }
  };

  const handleOAuthComplete = async () => {
    if (!authCode) {
      setMessage({ type: 'error', text: 'Please enter the authorization code' });
      return;
    }

    setLoading(true);
    setMessage(null);

    try {
      const response = await fetch('/api/drives/gdrive/complete-auth', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify({ authCode })
      });

      const data = await response.json();
      
      if (data.success) {
        setMessage({ type: 'success', text: 'Authentication successful!' });
        await mountDrive();
      } else {
        throw new Error('Authentication failed');
      }
    } catch (error) {
      setMessage({ type: 'error', text: `Failed to complete auth: ${error.message}` });
    } finally {
      setLoading(false);
    }
  };

  const handleTokenSetup = async () => {
    if (!token) {
      setMessage({ type: 'error', text: 'Please enter a token' });
      return;
    }

    setLoading(true);
    setMessage(null);

    try {
      const response = await fetch('/api/drives/gdrive/setup-token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        },
        body: JSON.stringify({ token, clientId, clientSecret })
      });

      const data = await response.json();
      
      if (data.success) {
        setMessage({ type: 'success', text: 'Google Drive configured with token!' });
        await mountDrive();
      } else {
        throw new Error('Setup failed');
      }
    } catch (error) {
      setMessage({ type: 'error', text: `Failed to setup: ${error.message}` });
    } finally {
      setLoading(false);
    }
  };

  const mountDrive = async () => {
    try {
      const response = await fetch('/api/drives/gdrive/mount', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('token')}`
        }
      });

      const data = await response.json();
      if (data.success) {
        setMessage({ type: 'success', text: 'Google Drive mounted successfully!' });
        setTimeout(() => navigate('/downloads'), 2000);
      }
    } catch (error) {
      console.error('Failed to mount drive:', error);
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setMessage({ type: 'info', text: 'Copied to clipboard!' });
    setTimeout(() => setMessage(null), 2000);
  };

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="mb-8">
        <h1 className="text-3xl font-bold mb-2">Google Drive Setup</h1>
        <p className="text-gray-600">Configure Google Drive for Crime show downloads</p>
      </div>

      {message && (
        <div className={`mb-6 p-4 rounded-lg flex items-start gap-3 ${
          message.type === 'success' ? 'bg-green-50 text-green-800' :
          message.type === 'error' ? 'bg-red-50 text-red-800' :
          'bg-blue-50 text-blue-800'
        }`}>
          {message.type === 'success' ? <Check className="h-5 w-5 mt-0.5" /> :
           message.type === 'error' ? <AlertCircle className="h-5 w-5 mt-0.5" /> :
           <Info className="h-5 w-5 mt-0.5" />}
          <span>{message.text}</span>
        </div>
      )}

      <div className="bg-white rounded-lg shadow">
        {/* Tabs */}
        <div className="border-b">
          <div className="flex">
            <button
              onClick={() => setActiveTab('service')}
              className={`px-6 py-3 font-medium border-b-2 transition-colors ${
                activeTab === 'service' 
                  ? 'border-blue-500 text-blue-600' 
                  : 'border-transparent text-gray-600 hover:text-gray-900'
              }`}
            >
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4" />
                Service Account (Recommended)
              </div>
            </button>
            <button
              onClick={() => setActiveTab('oauth')}
              className={`px-6 py-3 font-medium border-b-2 transition-colors ${
                activeTab === 'oauth' 
                  ? 'border-blue-500 text-blue-600' 
                  : 'border-transparent text-gray-600 hover:text-gray-900'
              }`}
            >
              <div className="flex items-center gap-2">
                <Link2 className="h-4 w-4" />
                OAuth (Interactive)
              </div>
            </button>
            <button
              onClick={() => setActiveTab('token')}
              className={`px-6 py-3 font-medium border-b-2 transition-colors ${
                activeTab === 'token' 
                  ? 'border-blue-500 text-blue-600' 
                  : 'border-transparent text-gray-600 hover:text-gray-900'
              }`}
            >
              <div className="flex items-center gap-2">
                <Key className="h-4 w-4" />
                Existing Token
              </div>
            </button>
          </div>
        </div>

        <div className="p-6">
          {/* Service Account Tab */}
          {activeTab === 'service' && (
            <div className="space-y-6">
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                <h3 className="font-semibold text-blue-900 mb-2">Service Account Setup (Best for Servers)</h3>
                <p className="text-sm text-blue-800 mb-3">
                  Service accounts don't require interactive authentication and work best for server environments.
                </p>
                <ol className="text-sm text-blue-800 space-y-2">
                  <li>1. Go to <a href="https://console.cloud.google.com" target="_blank" rel="noopener noreferrer" className="underline">Google Cloud Console</a></li>
                  <li>2. Create a project and enable Google Drive API</li>
                  <li>3. Create a service account with Editor role</li>
                  <li>4. Download the JSON key file</li>
                  <li>5. Share your Google Drive folder with the service account email</li>
                </ol>
                <button
                  onClick={() => window.open('/api/drives/gdrive/instructions', '_blank')}
                  className="mt-3 text-sm text-blue-600 hover:text-blue-700 underline"
                >
                  View detailed instructions
                </button>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Upload Service Account JSON File
                </label>
                <div className="border-2 border-dashed border-gray-300 rounded-lg p-6 text-center">
                  <Upload className="h-12 w-12 text-gray-400 mx-auto mb-2" />
                  <input
                    type="file"
                    accept=".json"
                    onChange={(e) => setServiceAccountFile(e.target.files?.[0] || null)}
                    className="hidden"
                    id="service-account-file"
                  />
                  <label htmlFor="service-account-file" className="cursor-pointer">
                    <span className="text-blue-600 hover:text-blue-700">Choose file</span>
                    {serviceAccountFile && (
                      <span className="ml-2 text-gray-600">({serviceAccountFile.name})</span>
                    )}
                  </label>
                </div>
              </div>

              <button
                onClick={handleServiceAccountUpload}
                disabled={!serviceAccountFile || loading}
                className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Setting up...
                  </>
                ) : (
                  <>
                    <HardDrive className="h-4 w-4" />
                    Setup Google Drive
                  </>
                )}
              </button>
            </div>
          )}

          {/* OAuth Tab */}
          {activeTab === 'oauth' && (
            <div className="space-y-6">
              {oauthStep === 'email' && (
                <>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Google Account Email
                    </label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                      placeholder="your-email@gmail.com"
                    />
                  </div>

                  <button
                    onClick={handleOAuthSetup}
                    disabled={!email || loading}
                    className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Getting auth URL...
                      </>
                    ) : (
                      <>
                        <Link2 className="h-4 w-4" />
                        Start Authentication
                      </>
                    )}
                  </button>
                </>
              )}

              {oauthStep === 'auth' && authUrl && (
                <>
                  <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4">
                    <h3 className="font-semibold text-yellow-900 mb-2">Authenticate with Google</h3>
                    <p className="text-sm text-yellow-800 mb-3">
                      Click the link below to authenticate with Google. After authorization, you'll receive a code.
                    </p>
                    <div className="flex items-center gap-2">
                      <a
                        href={authUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-600 hover:text-blue-700 underline text-sm break-all"
                      >
                        {authUrl.substring(0, 50)}...
                      </a>
                      <button
                        onClick={() => copyToClipboard(authUrl)}
                        className="text-gray-500 hover:text-gray-700"
                      >
                        <Copy className="h-4 w-4" />
                      </button>
                    </div>
                    <button
                      onClick={() => window.open(authUrl, '_blank')}
                      className="mt-3 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 flex items-center gap-2"
                    >
                      <ExternalLink className="h-4 w-4" />
                      Open in New Tab
                    </button>
                  </div>

                  <button
                    onClick={() => setOauthStep('code')}
                    className="w-full px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700"
                  >
                    I have the authorization code
                  </button>
                </>
              )}

              {oauthStep === 'code' && (
                <>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Authorization Code
                    </label>
                    <textarea
                      value={authCode}
                      onChange={(e) => setAuthCode(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                      rows={4}
                      placeholder="Paste the authorization code here..."
                    />
                  </div>

                  <button
                    onClick={handleOAuthComplete}
                    disabled={!authCode || loading}
                    className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Completing authentication...
                      </>
                    ) : (
                      <>
                        <Check className="h-4 w-4" />
                        Complete Setup
                      </>
                    )}
                  </button>
                </>
              )}
            </div>
          )}

          {/* Token Tab */}
          {activeTab === 'token' && (
            <div className="space-y-6">
              <div className="bg-gray-50 border border-gray-200 rounded-lg p-4">
                <h3 className="font-semibold text-gray-900 mb-2">Use Existing Token</h3>
                <p className="text-sm text-gray-700">
                  If you've already authenticated rclone on another machine, you can copy the token here.
                </p>
                <p className="text-sm text-gray-600 mt-2">
                  Run <code className="bg-gray-200 px-1 py-0.5 rounded">rclone config show</code> on the authenticated machine to get the token.
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Token (Required)
                </label>
                <textarea
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  rows={4}
                  placeholder='{"access_token":"...","token_type":"Bearer","refresh_token":"...","expiry":"..."}'
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Client ID (Optional)
                  </label>
                  <input
                    type="text"
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="Optional"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Client Secret (Optional)
                  </label>
                  <input
                    type="text"
                    value={clientSecret}
                    onChange={(e) => setClientSecret(e.target.value)}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="Optional"
                  />
                </div>
              </div>

              <button
                onClick={handleTokenSetup}
                disabled={!token || loading}
                className="w-full px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Setting up...
                  </>
                ) : (
                  <>
                    <Key className="h-4 w-4" />
                    Setup with Token
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default GoogleDriveSetup;
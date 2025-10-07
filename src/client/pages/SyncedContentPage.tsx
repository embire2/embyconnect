import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Play,
  Film,
  Tv,
  Info,
  Trash2,
  CheckCircle,
  XCircle,
  Link,
  Copy,
  Eye
} from 'lucide-react';
import { contentApi, SyncedContent, ProxyPlaybackInfo } from '../lib/api';

interface SyncedContentMetadata {
  year?: number;
  seriesName?: string;
  seasonName?: string;
  targetLibraryName?: string;
  [key: string]: unknown;
}

const SyncedContentPage: React.FC = () => {
  const queryClient = useQueryClient();
  const [showPlaybackInfo, setShowPlaybackInfo] = useState(false);
  const [playbackInfo, setPlaybackInfo] = useState<ProxyPlaybackInfo | null>(null);

  const { data: syncedItems, isLoading } = useQuery<SyncedContent[]>({
    queryKey: ['synced-items'],
    queryFn: contentApi.getSyncedItems,
  });

  const removeMutation = useMutation<{ message: string }, Error, string>({
    mutationFn: contentApi.removeFromSync,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['synced-items'] });
    },
  });

  const getMetadata = (metadataStr: string): SyncedContentMetadata => {
    try {
      const parsed = JSON.parse(metadataStr);
      return typeof parsed === 'object' && parsed !== null ? (parsed as SyncedContentMetadata) : {};
    } catch {
      return {};
    }
  };

  const getProxyUrl = (itemId: string, type: 'stream' | 'image' = 'stream', imageType?: string) => {
    const baseUrl = window.location.origin;
    if (type === 'stream') {
      return `${baseUrl}/api/proxy/stream/${itemId}`;
    } else {
      return `${baseUrl}/api/proxy/image/${itemId}/${imageType || 'Primary'}`;
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      alert('URL copied to clipboard!');
    });
  };

  const fetchPlaybackInfo = async (itemId: string) => {
    try {
      const response = await contentApi.getPlaybackInfo(itemId);
      setPlaybackInfo(response);
      setShowPlaybackInfo(true);
    } catch (error) {
      console.error('Failed to get playback info:', error);
      alert('Failed to get playback info');
    }
  };

  const testStream = (itemId: string) => {
    const streamUrl = getProxyUrl(itemId, 'stream');
    window.open(streamUrl, '_blank');
  };

  const getItemIcon = (type: string) => {
    switch (type) {
      case 'Movie':
        return <Film className="h-5 w-5 text-purple-500" />;
      case 'Series':
      case 'Season':
      case 'Episode':
        return <Tv className="h-5 w-5 text-blue-500" />;
      default:
        return <Play className="h-5 w-5 text-gray-500" />;
    }
  };

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <div className="mb-8">
        <h1 className="text-3xl font-bold mb-2">Synced Content</h1>
        <p className="text-gray-600">
          Content that is being proxied from Emby Server 1 to Emby Server 2
        </p>
      </div>

      {isLoading ? (
        <div className="text-center py-8">Loading synced content...</div>
      ) : !syncedItems || syncedItems.length === 0 ? (
        <div className="text-center py-12 text-gray-500">
          <p className="mb-4">No content synced yet</p>
          <p className="text-sm">Go to the Content page to search and sync content from Emby Server 1</p>
        </div>
      ) : (
        <div className="grid gap-4">
          {syncedItems.map((item) => {
            const metadata = getMetadata(item.metadata);
            const streamUrl = getProxyUrl(item.emby1_item_id, 'stream');
            const imageUrl = getProxyUrl(item.emby1_item_id, 'image', 'Primary');
            
            return (
              <div
                key={item.id}
                className="border rounded-lg bg-white shadow-sm hover:shadow-md transition-shadow"
              >
                <div className="p-4">
                  <div className="flex items-start justify-between">
                    <div className="flex items-start gap-3 flex-1">
                      {/* Thumbnail */}
                      <div className="w-20 h-28 bg-gray-200 rounded flex-shrink-0 overflow-hidden">
                        <img
                          src={imageUrl}
                          alt={item.name}
                          className="w-full h-full object-cover"
                          onError={(e) => {
                            (e.target as HTMLImageElement).style.display = 'none';
                          }}
                        />
                      </div>
                      
                      {/* Content Info */}
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-1">
                          {getItemIcon(item.type)}
                          <h3 className="font-semibold text-lg">{item.name}</h3>
                        </div>
                        
                        <div className="text-sm text-gray-600 space-y-1">
                          <p>Type: {item.type}</p>
                          {metadata.year && <p>Year: {metadata.year}</p>}
                          {metadata.seriesName && <p>Series: {metadata.seriesName}</p>}
                          {metadata.seasonName && <p>Season: {metadata.seasonName}</p>}
                          {metadata.targetLibraryName && (
                            <p className="font-medium text-blue-600">
                              📁 Library: {metadata.targetLibraryName}
                            </p>
                          )}
                        </div>
                        
                        <div className="flex items-center gap-4 mt-3">
                          <span className={`flex items-center gap-1 text-xs px-2 py-1 rounded ${
                            item.is_synced 
                              ? 'bg-green-100 text-green-700' 
                              : 'bg-yellow-100 text-yellow-700'
                          }`}>
                            {item.is_synced ? <CheckCircle className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                            {item.is_synced ? 'Synced' : 'Pending'}
                          </span>
                          
                          <span className={`flex items-center gap-1 text-xs px-2 py-1 rounded ${
                            item.is_enabled 
                              ? 'bg-blue-100 text-blue-700' 
                              : 'bg-gray-100 text-gray-700'
                          }`}>
                            {item.is_enabled ? 'Enabled' : 'Disabled'}
                          </span>
                        </div>
                      </div>
                    </div>
                    
                    {/* Actions */}
                    <div className="flex flex-col gap-2">
                      {(item.type === 'Movie' || item.type === 'Episode') && (
                        <>
                          <button
                            onClick={() => testStream(item.emby1_item_id)}
                            className="flex items-center gap-1 px-3 py-1 bg-blue-500 text-white rounded-lg hover:bg-blue-600 text-sm"
                            title="Test stream in new window"
                          >
                            <Play className="h-4 w-4" />
                            Test Stream
                          </button>
                          
                          <button
                            onClick={() => copyToClipboard(streamUrl)}
                            className="flex items-center gap-1 px-3 py-1 bg-gray-500 text-white rounded-lg hover:bg-gray-600 text-sm"
                            title="Copy stream URL"
                          >
                            <Copy className="h-4 w-4" />
                            Copy URL
                          </button>
                        </>
                      )}
                      
                      <button
                        onClick={() => fetchPlaybackInfo(item.emby1_item_id)}
                        className="flex items-center gap-1 px-3 py-1 bg-purple-500 text-white rounded-lg hover:bg-purple-600 text-sm"
                        title="View playback info"
                      >
                        <Info className="h-4 w-4" />
                        Info
                      </button>
                      
                      <button
                        onClick={() => removeMutation.mutate(item.emby1_item_id)}
                        className="flex items-center gap-1 px-3 py-1 bg-red-500 text-white rounded-lg hover:bg-red-600 text-sm"
                        title="Remove from sync"
                      >
                        <Trash2 className="h-4 w-4" />
                        Remove
                      </button>
                    </div>
                  </div>
                  
                  {/* Stream URLs */}
                  <div className="mt-4 p-3 bg-gray-50 rounded text-xs space-y-1">
                    <p className="font-semibold mb-2">Proxy URLs:</p>
                    <div className="flex items-center gap-2">
                      <Link className="h-3 w-3" />
                      <span className="font-mono text-gray-600 flex-1 truncate">
                        Stream: {streamUrl}
                      </span>
                      <button
                        onClick={() => copyToClipboard(streamUrl)}
                        className="text-blue-500 hover:text-blue-700"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <Eye className="h-3 w-3" />
                      <span className="font-mono text-gray-600 flex-1 truncate">
                        Thumbnail: {imageUrl}
                      </span>
                      <button
                        onClick={() => copyToClipboard(imageUrl)}
                        className="text-blue-500 hover:text-blue-700"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Playback Info Modal */}
      {showPlaybackInfo && playbackInfo && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg p-6 max-w-2xl max-h-[80vh] overflow-auto">
            <h2 className="text-xl font-bold mb-4">Playback Information</h2>
            <pre className="bg-gray-100 p-4 rounded text-xs overflow-auto">
              {JSON.stringify(playbackInfo, null, 2)}
            </pre>
            <button
              onClick={() => setShowPlaybackInfo(false)}
              className="mt-4 px-4 py-2 bg-gray-500 text-white rounded hover:bg-gray-600"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default SyncedContentPage;

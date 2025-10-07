import { Request, Response } from 'express';
import axios from 'axios';
import { EmbyClient } from './emby-client';
import { DatabaseService } from './database';
import { logger } from '../utils/logger';
import { pipeline } from 'stream';
import { promisify } from 'util';
import type { EmbyMediaSource } from '../types/emby';

const streamPipeline = promisify(pipeline);

interface ProxiedMediaSource extends EmbyMediaSource {
  DirectStreamUrl: string;
  TranscodingUrl: null;
  RequiresOpening: boolean;
  RequiresClosing: boolean;
}

interface ProxyPlaybackInfo {
  MediaSources: ProxiedMediaSource[];
  PlaySessionId: string;
}

export class StreamingProxyService {
  private emby1: EmbyClient;
  private emby2: EmbyClient;
  private db: DatabaseService;
  private emby1Url: string;
  private emby1ApiKey: string;

  constructor(
    emby1Url: string,
    emby1ApiKey: string,
    emby2Url: string,
    emby2ApiKey: string,
    db: DatabaseService
  ) {
    this.emby1Url = emby1Url;
    this.emby1ApiKey = emby1ApiKey;
    this.emby1 = new EmbyClient(emby1Url, emby1ApiKey);
    this.emby2 = new EmbyClient(emby2Url, emby2ApiKey);
    this.db = db;
  }

  /**
   * Proxy video stream from Emby 1
   */
  async proxyVideoStream(req: Request, res: Response, itemId: string): Promise<void> {
    try {
      // Check if this item is in our sync database
      const syncedItem = await this.db.getSyncedContentByEmby1Id(itemId);
      if (!syncedItem || !syncedItem.is_enabled) {
        res.status(404).json({ error: 'Content not available for streaming' });
        return;
      }

      // Get item details from Emby 1
      const item = await this.emby1.getItem(itemId);
      
      if (!item.MediaSources || item.MediaSources.length === 0) {
        res.status(404).json({ error: 'No media sources available' });
        return;
      }

      // Build the direct stream URL
      const mediaSourceId = item.MediaSources[0].Id;
      const streamUrl = `${this.emby1Url}/Videos/${itemId}/stream`;
      
      // Proxy headers from the original request
      const headers: Record<string, string> = {
        'X-Emby-Token': this.emby1ApiKey,
      };

      // Handle range requests for seeking
      const rangeHeader = req.headers.range;
      if (typeof rangeHeader === 'string') {
        headers.Range = rangeHeader;
      } else if (Array.isArray(rangeHeader)) {
        headers.Range = rangeHeader.join(',');
      }

      // Set up query parameters
      const params: Record<string, string> = {
        api_key: this.emby1ApiKey,
        MediaSourceId: mediaSourceId,
        Static: 'true', // Direct stream without transcoding
      };

      // Add any client parameters
      const audioCodec = this.getQueryValue(req.query.audioCodec);
      if (audioCodec) {
        params.AudioCodec = audioCodec;
      }
      const videoCodec = this.getQueryValue(req.query.videoCodec);
      if (videoCodec) {
        params.VideoCodec = videoCodec;
      }
      const maxBitrate = this.getQueryValue(req.query.maxBitrate);
      if (maxBitrate) {
        params.MaxBitrate = maxBitrate;
      }
      const startTimeTicks = this.getQueryValue(req.query.startTimeTicks);
      if (startTimeTicks) {
        params.StartTimeTicks = startTimeTicks;
      }

      logger.info(`Proxying stream for ${item.Name} (${itemId})`);

      // Make the request to Emby 1
      const response = await axios({
        method: 'GET',
        url: streamUrl,
        params,
        headers,
        responseType: 'stream',
        validateStatus: () => true, // Handle all status codes
      });

      // Forward the status code
      res.status(response.status);

      // Forward important headers
      const headersToForward = [
        'content-type',
        'content-length',
        'content-range',
        'accept-ranges',
        'cache-control',
        'etag',
        'last-modified',
      ];

      headersToForward.forEach(header => {
        if (response.headers[header]) {
          res.setHeader(header, response.headers[header]);
        }
      });

      // Add CORS headers if needed
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Range');

      // Stream the response
      await streamPipeline(response.data, res);
      
    } catch (error) {
      logger.error(`Stream proxy error for item ${itemId}:`, error);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to proxy stream' });
      }
    }
  }

  /**
   * Proxy image/thumbnail from Emby 1
   */
  async proxyImage(req: Request, res: Response, itemId: string, imageType: string): Promise<void> {
    try {
      // Build the image URL
      const imageUrl = `${this.emby1Url}/Items/${itemId}/Images/${imageType}`;
      
      const params: Record<string, string> = {
        api_key: this.emby1ApiKey,
      };

      // Add optional parameters
      const maxWidth = this.getQueryValue(req.query.maxWidth);
      if (maxWidth) {
        params.maxWidth = maxWidth;
      }
      const maxHeight = this.getQueryValue(req.query.maxHeight);
      if (maxHeight) {
        params.maxHeight = maxHeight;
      }
      const quality = this.getQueryValue(req.query.quality);
      if (quality) {
        params.quality = quality;
      }
      const tag = this.getQueryValue(req.query.tag);
      if (tag) {
        params.tag = tag;
      }

      // Make the request to Emby 1
      const response = await axios({
        method: 'GET',
        url: imageUrl,
        params,
        responseType: 'stream',
        validateStatus: () => true,
      });

      // Forward the status code and content type
      res.status(response.status);
      if (response.headers['content-type']) {
        res.setHeader('content-type', response.headers['content-type']);
      }
      if (response.headers['content-length']) {
        res.setHeader('content-length', response.headers['content-length']);
      }

      // Cache images for better performance
      res.setHeader('Cache-Control', 'public, max-age=86400'); // Cache for 1 day

      // Stream the image
      await streamPipeline(response.data, res);
      
    } catch (error) {
      logger.error(`Image proxy error for item ${itemId}:`, error);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to proxy image' });
      }
    }
  }

  /**
   * Proxy subtitle tracks from Emby 1
   */
  async proxySubtitles(req: Request, res: Response, itemId: string, index: string): Promise<void> {
    try {
      const subtitleUrl = `${this.emby1Url}/Videos/${itemId}/${index}/Subtitles`;
      
      const params: Record<string, string> = {
        api_key: this.emby1ApiKey,
      };

      const format = this.getQueryValue(req.query.format);
      if (format) {
        params.format = format;
      }

      // Make the request to Emby 1
      const response = await axios({
        method: 'GET',
        url: subtitleUrl,
        params,
        responseType: 'stream',
        validateStatus: () => true,
      });

      // Forward the response
      res.status(response.status);
      if (response.headers['content-type']) {
        res.setHeader('content-type', response.headers['content-type']);
      }

      await streamPipeline(response.data, res);
      
    } catch (error) {
      logger.error(`Subtitle proxy error for item ${itemId}:`, error);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to proxy subtitles' });
      }
    }
  }

  private getQueryValue(value: unknown): string | undefined {
    if (typeof value === 'string') {
      return value;
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
    if (Array.isArray(value) && value.length > 0) {
      return this.getQueryValue(value[0]);
    }
    return undefined;
  }

  /**
   * Get playback info for a proxied item
   */
  async getPlaybackInfo(itemId: string): Promise<ProxyPlaybackInfo> {
    try {
      const item = await this.emby1.getItem(itemId);
      
      if (!item.MediaSources || item.MediaSources.length === 0) {
        throw new Error('No media sources available');
      }

      const mediaSource = item.MediaSources[0];
      const baseUrl = process.env.PUBLIC_URL || 'https://emby.openweb.live';

      const proxiedSource: ProxiedMediaSource = {
        ...mediaSource,
        Path: `${baseUrl}/api/proxy/stream/${itemId}`,
        DirectStreamUrl: `${baseUrl}/api/proxy/stream/${itemId}`,
        TranscodingUrl: null,
        SupportsDirectStream: true,
        SupportsDirectPlay: false,
        SupportsTranscoding: false,
        IsRemote: true,
        Protocol: 'Http',
        RequiresOpening: false,
        RequiresClosing: false,
      };

      return {
        MediaSources: [proxiedSource],
        PlaySessionId: `proxy_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`,
      };
      
    } catch (error) {
      logger.error(`Failed to get playback info for ${itemId}:`, error);
      throw error;
    }
  }

  /**
   * Create a .strm file content for Emby 2
   */
  generateStrmContent(itemId: string): string {
    const baseUrl = process.env.PUBLIC_URL || 'https://emby.openweb.live';
    return `${baseUrl}/api/proxy/stream/${itemId}`;
  }

  /**
   * Register proxied content with Emby 2
   * This would create virtual entries that point to our proxy
   */
  async registerProxiedContent(itemId: string): Promise<void> {
    try {
      const item = await this.emby1.getItem(itemId);
      const syncedItem = await this.db.getSyncedContentByEmby1Id(itemId);
      
      if (!syncedItem) {
        throw new Error('Item not in sync database');
      }

      // For now, we store the proxy URL in our database
      // In a full implementation, we would:
      // 1. Create .strm files in a folder accessible to Emby 2
      // 2. Or use Emby's API to create virtual entries
      // 3. Add the items to a special "EmbyConnect Proxy" library

      const proxyUrl = this.generateStrmContent(itemId);
      
      logger.info(`Registered proxy for ${item.Name}: ${proxyUrl}`);
      
      // Update the database to mark as synced
      await this.db.updateContentSyncStatus(itemId, true, `proxy_${itemId}`);
      
    } catch (error) {
      logger.error(`Failed to register proxied content ${itemId}:`, error);
      throw error;
    }
  }

  /**
   * Create a virtual library on Emby 2 for proxied content
   */
  async ensureProxyLibrary(): Promise<string> {
    try {
      const libraries = await this.emby2.getLibraries();
      const proxyLibrary = libraries.find(lib => lib.Name === 'EmbyConnect Proxy');
      
      if (!proxyLibrary) {
        logger.info('Creating EmbyConnect Proxy library on Emby 2...');
        // This would need to be implemented based on Emby's API
        // For now, we assume it exists or needs manual creation
        throw new Error('Please create an "EmbyConnect Proxy" library on Emby 2 manually');
      }

      return proxyLibrary.Id;
      
    } catch (error) {
      logger.error('Failed to ensure proxy library:', error);
      throw error;
    }
  }
}

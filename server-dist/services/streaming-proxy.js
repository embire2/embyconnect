"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.StreamingProxyService = void 0;
const axios_1 = __importDefault(require("axios"));
const emby_client_1 = require("./emby-client");
const logger_1 = require("../utils/logger");
const stream_1 = require("stream");
const util_1 = require("util");
const streamPipeline = (0, util_1.promisify)(stream_1.pipeline);
class StreamingProxyService {
    emby1;
    emby2;
    db;
    emby1Url;
    emby1ApiKey;
    constructor(emby1Url, emby1ApiKey, emby2Url, emby2ApiKey, db) {
        this.emby1Url = emby1Url;
        this.emby1ApiKey = emby1ApiKey;
        this.emby1 = new emby_client_1.EmbyClient(emby1Url, emby1ApiKey);
        this.emby2 = new emby_client_1.EmbyClient(emby2Url, emby2ApiKey);
        this.db = db;
    }
    /**
     * Proxy video stream from Emby 1
     */
    async proxyVideoStream(req, res, itemId) {
        try {
            // Check if this item is in our sync database
            const syncedItem = this.db.getSyncedContentByEmby1Id(itemId);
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
            const headers = {
                'X-Emby-Token': this.emby1ApiKey,
            };
            // Handle range requests for seeking
            if (req.headers.range) {
                headers['Range'] = req.headers.range;
            }
            // Set up query parameters
            const params = {
                api_key: this.emby1ApiKey,
                MediaSourceId: mediaSourceId,
                Static: 'true', // Direct stream without transcoding
            };
            // Add any client parameters
            if (req.query.audioCodec)
                params.AudioCodec = req.query.audioCodec;
            if (req.query.videoCodec)
                params.VideoCodec = req.query.videoCodec;
            if (req.query.maxBitrate)
                params.MaxBitrate = req.query.maxBitrate;
            if (req.query.startTimeTicks)
                params.StartTimeTicks = req.query.startTimeTicks;
            logger_1.logger.info(`Proxying stream for ${item.Name} (${itemId})`);
            // Make the request to Emby 1
            const response = await (0, axios_1.default)({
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
        }
        catch (error) {
            logger_1.logger.error(`Stream proxy error for item ${itemId}:`, error);
            if (!res.headersSent) {
                res.status(500).json({ error: 'Failed to proxy stream' });
            }
        }
    }
    /**
     * Proxy image/thumbnail from Emby 1
     */
    async proxyImage(req, res, itemId, imageType) {
        try {
            // Build the image URL
            const imageUrl = `${this.emby1Url}/Items/${itemId}/Images/${imageType}`;
            const params = {
                api_key: this.emby1ApiKey,
            };
            // Add optional parameters
            if (req.query.maxWidth)
                params.maxWidth = req.query.maxWidth;
            if (req.query.maxHeight)
                params.maxHeight = req.query.maxHeight;
            if (req.query.quality)
                params.quality = req.query.quality;
            if (req.query.tag)
                params.tag = req.query.tag;
            // Make the request to Emby 1
            const response = await (0, axios_1.default)({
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
        }
        catch (error) {
            logger_1.logger.error(`Image proxy error for item ${itemId}:`, error);
            if (!res.headersSent) {
                res.status(500).json({ error: 'Failed to proxy image' });
            }
        }
    }
    /**
     * Proxy subtitle tracks from Emby 1
     */
    async proxySubtitles(req, res, itemId, index) {
        try {
            const subtitleUrl = `${this.emby1Url}/Videos/${itemId}/${index}/Subtitles`;
            const params = {
                api_key: this.emby1ApiKey,
            };
            if (req.query.format)
                params.format = req.query.format;
            // Make the request to Emby 1
            const response = await (0, axios_1.default)({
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
        }
        catch (error) {
            logger_1.logger.error(`Subtitle proxy error for item ${itemId}:`, error);
            if (!res.headersSent) {
                res.status(500).json({ error: 'Failed to proxy subtitles' });
            }
        }
    }
    /**
     * Get playback info for a proxied item
     */
    async getPlaybackInfo(itemId) {
        try {
            const item = await this.emby1.getItem(itemId);
            if (!item.MediaSources || item.MediaSources.length === 0) {
                throw new Error('No media sources available');
            }
            const mediaSource = item.MediaSources[0];
            const baseUrl = process.env.PUBLIC_URL || 'https://emby.openweb.live';
            // Build proxy URLs for the media
            const playbackInfo = {
                MediaSources: [{
                        ...mediaSource,
                        Path: `${baseUrl}/api/proxy/stream/${itemId}`,
                        DirectStreamUrl: `${baseUrl}/api/proxy/stream/${itemId}`,
                        TranscodingUrl: null, // We're doing direct streaming only
                        SupportsDirectStream: true,
                        SupportsDirectPlay: false, // Force streaming through our proxy
                        SupportsTranscoding: false,
                        IsRemote: true,
                        Protocol: 'Http',
                        RequiresOpening: false,
                        RequiresClosing: false,
                    }],
                PlaySessionId: `proxy_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            };
            return playbackInfo;
        }
        catch (error) {
            logger_1.logger.error(`Failed to get playback info for ${itemId}:`, error);
            throw error;
        }
    }
    /**
     * Create a .strm file content for Emby 2
     */
    generateStrmContent(itemId) {
        const baseUrl = process.env.PUBLIC_URL || 'https://emby.openweb.live';
        return `${baseUrl}/api/proxy/stream/${itemId}`;
    }
    /**
     * Register proxied content with Emby 2
     * This would create virtual entries that point to our proxy
     */
    async registerProxiedContent(itemId) {
        try {
            const item = await this.emby1.getItem(itemId);
            const syncedItem = this.db.getSyncedContentByEmby1Id(itemId);
            if (!syncedItem) {
                throw new Error('Item not in sync database');
            }
            // For now, we store the proxy URL in our database
            // In a full implementation, we would:
            // 1. Create .strm files in a folder accessible to Emby 2
            // 2. Or use Emby's API to create virtual entries
            // 3. Add the items to a special "EmbyConnect Proxy" library
            const proxyUrl = this.generateStrmContent(itemId);
            logger_1.logger.info(`Registered proxy for ${item.Name}: ${proxyUrl}`);
            // Update the database to mark as synced
            this.db.updateContentSyncStatus(itemId, true, `proxy_${itemId}`);
        }
        catch (error) {
            logger_1.logger.error(`Failed to register proxied content ${itemId}:`, error);
            throw error;
        }
    }
    /**
     * Create a virtual library on Emby 2 for proxied content
     */
    async ensureProxyLibrary() {
        try {
            const libraries = await this.emby2.getLibraries();
            let proxyLibrary = libraries.find(lib => lib.Name === 'EmbyConnect Proxy');
            if (!proxyLibrary) {
                logger_1.logger.info('Creating EmbyConnect Proxy library on Emby 2...');
                // This would need to be implemented based on Emby's API
                // For now, we assume it exists or needs manual creation
                throw new Error('Please create an "EmbyConnect Proxy" library on Emby 2 manually');
            }
            return proxyLibrary.Id;
        }
        catch (error) {
            logger_1.logger.error('Failed to ensure proxy library:', error);
            throw error;
        }
    }
}
exports.StreamingProxyService = StreamingProxyService;
//# sourceMappingURL=streaming-proxy.js.map
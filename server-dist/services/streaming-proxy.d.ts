import { Request, Response } from 'express';
import { DatabaseService } from './database';
export declare class StreamingProxyService {
    private emby1;
    private emby2;
    private db;
    private emby1Url;
    private emby1ApiKey;
    constructor(emby1Url: string, emby1ApiKey: string, emby2Url: string, emby2ApiKey: string, db: DatabaseService);
    /**
     * Proxy video stream from Emby 1
     */
    proxyVideoStream(req: Request, res: Response, itemId: string): Promise<void>;
    /**
     * Proxy image/thumbnail from Emby 1
     */
    proxyImage(req: Request, res: Response, itemId: string, imageType: string): Promise<void>;
    /**
     * Proxy subtitle tracks from Emby 1
     */
    proxySubtitles(req: Request, res: Response, itemId: string, index: string): Promise<void>;
    /**
     * Get playback info for a proxied item
     */
    getPlaybackInfo(itemId: string): Promise<any>;
    /**
     * Create a .strm file content for Emby 2
     */
    generateStrmContent(itemId: string): string;
    /**
     * Register proxied content with Emby 2
     * This would create virtual entries that point to our proxy
     */
    registerProxiedContent(itemId: string): Promise<void>;
    /**
     * Create a virtual library on Emby 2 for proxied content
     */
    ensureProxyLibrary(): Promise<string>;
}
//# sourceMappingURL=streaming-proxy.d.ts.map
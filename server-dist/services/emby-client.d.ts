import { AxiosInstance } from 'axios';
import { EmbyItem, EmbyLibrary, EmbyUser, EmbySystemInfo } from '../types/emby';
export declare class EmbyClient {
    client: AxiosInstance;
    private serverUrl;
    private apiKey;
    constructor(serverUrl: string, apiKey: string);
    getSystemInfo(): Promise<EmbySystemInfo>;
    getUsers(): Promise<EmbyUser[]>;
    getLibraries(userId?: string): Promise<EmbyLibrary[]>;
    getItems(params: {
        userId?: string;
        parentId?: string;
        includeItemTypes?: string[];
        recursive?: boolean;
        sortBy?: string;
        sortOrder?: 'Ascending' | 'Descending';
        limit?: number;
        startIndex?: number;
        fields?: string[];
        enableImages?: boolean;
        enableUserData?: boolean;
        enableTotalRecordCount?: boolean;
    }): Promise<{
        Items: EmbyItem[];
        TotalRecordCount: number;
    }>;
    getItem(itemId: string, userId?: string): Promise<EmbyItem>;
    searchItems(query: string, params?: {
        userId?: string;
        includeItemTypes?: string[];
        limit?: number;
        searchTerm?: string;
    }): Promise<{
        Items: EmbyItem[];
        TotalRecordCount: number;
    }>;
    getImageUrl(itemId: string, imageType?: 'Primary' | 'Backdrop' | 'Banner' | 'Logo' | 'Thumb', tag?: string): string;
    createVirtualFolder(name: string, collectionType: string, paths: string[]): Promise<void>;
    searchContent(query: string): Promise<EmbyItem[]>;
    getSeasons(seriesId: string): Promise<EmbyItem[]>;
    getEpisodes(seasonId: string): Promise<EmbyItem[]>;
    addVirtualFolderPath(libraryName: string, path: string): Promise<void>;
    removeVirtualFolderPath(libraryName: string, path: string): Promise<void>;
    refreshLibrary(libraryId?: string): Promise<void>;
    getDirectStreamUrl(itemId: string, mediaSourceId: string): string;
    getStreamUrl(itemId: string, mediaSourceId: string): string;
    getLatestMovies(libraryIds: string[], limit?: number): Promise<EmbyItem[]>;
    searchMoviesInLibraries(query: string, libraryIds: string[], limit?: number): Promise<EmbyItem[]>;
    getMovieLibraries(): Promise<EmbyLibrary[]>;
    findSeriesByName(seriesName: string): Promise<EmbyItem | null>;
    findMovieByName(movieName: string): Promise<EmbyItem | null>;
    itemExists(itemId: string): Promise<boolean>;
    testConnection(): Promise<boolean>;
}
//# sourceMappingURL=emby-client.d.ts.map
import { DatabaseService } from './database';
import { DriveManager } from './drive-manager';
import { EmbyClient } from './emby-client';
export interface LibraryDriveMapping {
    id?: number;
    libraryId: string;
    libraryName: string;
    libraryType: string;
    drivePath: string;
    driveName?: string;
    destinationPath?: string;
    relativePath?: string;
    priority: number;
    isActive: boolean;
    createdAt?: Date;
    updatedAt?: Date;
}
export interface DriveStats {
    drivePath: string;
    driveName: string;
    assignedLibraries: string[];
    totalSpace: number;
    freeSpace: number;
    usedSpace: number;
    percentUsed: number;
}
export declare class LibraryDriveMapper {
    private db;
    private driveManager;
    private emby2Client?;
    constructor(db: DatabaseService, driveManager: DriveManager, emby2Client?: EmbyClient);
    private initializeDatabase;
    /**
     * Get all available libraries from Emby 2
     */
    getEmby2Libraries(): Promise<any[]>;
    /**
     * Create or update a library-drive mapping
     */
    createMapping(mapping: LibraryDriveMapping & {
        relativePath?: string;
    }): LibraryDriveMapping;
    /**
     * Get all mappings
     */
    getAllMappings(): LibraryDriveMapping[];
    /**
     * Get active mappings for a specific library
     */
    getMappingsForLibrary(libraryId: string): LibraryDriveMapping[];
    /**
     * Get the best drive for a library (considering space and priority)
     */
    getBestDriveForLibrary(libraryId: string): Promise<string | null>;
    /**
     * Get drive for content based on its type
     */
    getDriveForContent(contentType: string, libraryId?: string): Promise<string | null>;
    /**
     * Delete a mapping
     */
    deleteMapping(id: number): boolean;
    deactivateMappingsForDrive(drivePath: string): number;
    /**
     * Toggle mapping active status
     */
    toggleMappingStatus(id: number): boolean;
    /**
     * Get drive statistics with assigned libraries
     */
    getDriveStatistics(): Promise<DriveStats[]>;
    /**
     * Auto-assign libraries to drives based on available space
     */
    autoAssignLibraries(): Promise<void>;
    resolveDestinationForLibrary(libraryId: string): string | null;
    private formatMapping;
}
export default LibraryDriveMapper;
//# sourceMappingURL=library-drive-mapper.d.ts.map
import { DatabaseService } from './database';
export interface DriveInfo {
    path: string;
    name: string;
    type: 'network' | 'gdrive' | 'local' | 'custom';
    totalSpace: number;
    freeSpace: number;
    usedSpace: number;
    percentUsed: number;
    isMounted: boolean;
    isWritable: boolean;
}
export interface DriveConfig {
    path: string;
    name: string;
    type: 'network' | 'gdrive' | 'local' | 'custom';
    mountCommand?: string;
    checkCommand?: string;
}
export interface DirectoryEntry {
    name: string;
    fullPath: string;
    relativePath: string;
    hasSubdirectories: boolean;
}
export interface BreadcrumbEntry {
    name: string;
    relativePath: string;
}
export interface DirectoryListing {
    basePath: string;
    currentPath: string;
    relativePath: string;
    directories: DirectoryEntry[];
    breadcrumbs: BreadcrumbEntry[];
}
export declare class DriveManager {
    private staticDrives;
    private googleDriveAuth;
    private db?;
    constructor(db?: DatabaseService);
    private initializeDrives;
    /**
     * Dynamically discover all mounted drives including Google Drive mounts
     */
    private discoverMountedDrives;
    getDriveInfo(drivePath: string): Promise<DriveInfo | null>;
    getAllDrives(): Promise<DriveInfo[]>;
    private getCustomDriveConfigs;
    mountWithCommand(command: string): Promise<{
        success: boolean;
        stdout: string;
        stderr: string;
    }>;
    removeDirectory(targetPath: string): Promise<boolean>;
    listDirectories(drivePath: string, relativePath?: string): Promise<DirectoryListing>;
    private isDriveMounted;
    private isDriveWritable;
    findExistingShowDirectory(showName: string): Promise<{
        drive: string;
        path: string;
    } | null>;
    createShowDirectory(drivePath: string, showName: string): Promise<string>;
    formatBytes(bytes: number): string;
    mountGoogleDrive(): Promise<boolean>;
    unmountDrive(drivePath: string): Promise<boolean>;
    getDriveForShow(showName: string): Promise<string>;
    setupGoogleDriveWithServiceAccount(serviceAccountPath: string): Promise<boolean>;
    setupGoogleDriveOAuth(email: string): Promise<{
        success: boolean;
        authUrl?: string;
        message?: string;
    }>;
    completeGoogleDriveAuth(authCode: string): Promise<boolean>;
    setupGoogleDriveWithToken(token: string, clientId?: string, clientSecret?: string): Promise<boolean>;
    mountGoogleDriveWithAuth(): Promise<boolean>;
    getGoogleDriveInstructions(): string;
}
//# sourceMappingURL=drive-manager.d.ts.map
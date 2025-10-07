import { EventEmitter } from 'events';
export interface SimpleDriveConfig {
    driveName: string;
    mountPath: string;
    driveFolder?: string;
}
export interface DriveAuthSession {
    sessionId: string;
    authUrl: string;
    remoteName: string;
    status: 'pending' | 'authenticated' | 'failed';
    expiresAt: Date;
}
export declare class SimpleGoogleDriveMount extends EventEmitter {
    private configPath;
    private authSessions;
    private mountedDrives;
    constructor();
    private ensureConfigDirectory;
    private loadMountedDrives;
    /**
     * Start OAuth authentication flow using rclone's built-in OAuth app
     * This doesn't require the user to create their own Google Cloud project
     */
    startAuthentication(driveName: string): Promise<DriveAuthSession>;
    /**
     * Start rclone authorization process
     */
    private startRcloneAuthorization;
    /**
     * Complete authentication with the authorization token
     */
    completeAuthentication(sessionId: string, authToken: string): Promise<{
        success: boolean;
        remoteName?: string;
    }>;
    /**
     * Mount a configured Google Drive
     */
    mountDrive(config: SimpleDriveConfig): Promise<boolean>;
    /**
     * Unmount a drive
     */
    unmountDrive(mountPath: string): Promise<boolean>;
    /**
     * List all configured Google Drive remotes
     */
    listConfiguredDrives(): Promise<string[]>;
    /**
     * Delete a configured Google Drive remote
     */
    deleteDrive(driveName: string): Promise<boolean>;
    /**
     * Get mounted drives
     */
    getMountedDrives(): SimpleDriveConfig[];
    /**
     * Test if a drive is accessible
     */
    private testDriveAccess;
    /**
     * Update rclone config
     */
    private updateRcloneConfig;
    /**
     * Generate unique session ID
     */
    private generateSessionId;
    /**
     * Clean up expired authentication sessions
     */
    private cleanupExpiredSessions;
    /**
     * Quick setup with one-click authentication URL
     */
    getQuickSetupUrl(driveName: string): Promise<string>;
}
export default SimpleGoogleDriveMount;
//# sourceMappingURL=simple-gdrive-mount.d.ts.map
export interface GoogleDriveConfig {
    email: string;
    password: string;
    twoFactorCode?: string;
    remoteName?: string;
    mountPath?: string;
    driveFolder?: string;
}
export declare class GoogleDriveAuth {
    private configPath;
    private tokenCachePath;
    constructor();
    private ensureConfigDirectory;
    /**
     * Setup Google Drive using service account (no interactive auth needed)
     * This is the recommended approach for server environments
     */
    setupWithServiceAccount(serviceAccountPath: string, remoteName?: string): Promise<boolean>;
    /**
     * Setup Google Drive using OAuth2 with automated token retrieval
     * This uses rclone's headless authentication
     */
    setupWithOAuth(config: GoogleDriveConfig): Promise<{
        success: boolean;
        authUrl?: string;
        message?: string;
    }>;
    /**
     * Complete OAuth authentication with the code from Google
     */
    completeOAuthWithCode(remoteName: string, authCode: string): Promise<boolean>;
    /**
     * Alternative: Use rclone's web GUI for authentication
     * This starts a local web server for authentication
     */
    setupWithWebGUI(port?: number): Promise<{
        success: boolean;
        url?: string;
        message?: string;
    }>;
    /**
     * Mount Google Drive to filesystem
     */
    mountDrive(remoteName?: string, mountPath?: string, driveFolder?: string): Promise<boolean>;
    /**
     * Unmount Google Drive
     */
    unmountDrive(mountPath?: string): Promise<boolean>;
    /**
     * Test if Google Drive is accessible
     */
    testDriveAccess(remoteName?: string): Promise<boolean>;
    /**
     * Create service account instructions
     */
    getServiceAccountInstructions(): string;
    /**
     * Setup using existing rclone config token
     * This is useful if you've already authenticated on another machine
     */
    setupWithExistingToken(remoteName: string, token: string, clientId?: string, clientSecret?: string): Promise<boolean>;
    /**
     * Get current rclone config for a remote
     */
    getRemoteConfig(remoteName: string): Promise<any>;
}
//# sourceMappingURL=google-drive-auth.d.ts.map
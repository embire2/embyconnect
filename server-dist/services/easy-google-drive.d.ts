export interface GoogleDriveAuthResult {
    success: boolean;
    message: string;
    authUrl?: string;
    configCommand?: string;
    mountPath?: string;
}
export declare class EasyGoogleDriveService {
    private mountPrefix;
    /**
     * Step 1: Generate the authorization URL for Google Drive
     */
    getAuthorizationUrl(driveName: string): Promise<GoogleDriveAuthResult>;
    /**
     * Step 2: Complete authorization with the token and mount the drive
     */
    authorizeAndMount(driveName: string, authToken: string, clientId?: string, clientSecret?: string): Promise<GoogleDriveAuthResult>;
    /**
     * Simple one-step mount for users who already have a token
     */
    quickMount(driveName: string, token: string, clientId?: string, clientSecret?: string): Promise<GoogleDriveAuthResult>;
    /**
     * Get instructions for manual authorization
     */
    getManualInstructions(): string;
}
declare const _default: EasyGoogleDriveService;
export default _default;
//# sourceMappingURL=easy-google-drive.d.ts.map
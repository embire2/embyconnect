export interface GoogleDriveConfig {
    name: string;
    clientId?: string;
    clientSecret?: string;
    useDefaultCredentials?: boolean;
}
export interface S3Config {
    name: string;
    provider: 'AWS' | 'Wasabi' | 'Backblaze' | 'Other';
    accessKey: string;
    secretKey: string;
    endpoint?: string;
    bucket: string;
}
export interface AzureConfig {
    name: string;
    accountName: string;
    accountKey: string;
    container: string;
}
export interface SmbConfig {
    name: string;
    share: string;
    username?: string;
    password?: string;
    domain?: string;
}
export interface MountWizardResult {
    success: boolean;
    message: string;
    mountPath?: string;
    remoteName?: string;
}
export declare class MountWizardService {
    private mountPrefix;
    private rcloneConfigPath;
    /**
     * Google Drive Wizard - Simplified mounting
     */
    mountGoogleDrive(config: GoogleDriveConfig): Promise<MountWizardResult>;
    /**
     * Create Google Drive config in rclone
     */
    private createGoogleDriveConfig;
    /**
     * Authorize Google Drive (handles OAuth flow)
     */
    private authorizeGoogleDrive;
    /**
     * S3-Compatible Storage Wizard
     */
    mountS3Storage(config: S3Config): Promise<MountWizardResult>;
    /**
     * Create S3 config in rclone
     */
    private createS3Config;
    /**
     * Test S3 connection
     */
    private testS3Connection;
    /**
     * Azure Storage Wizard
     */
    mountAzureStorage(config: AzureConfig): Promise<MountWizardResult>;
    /**
     * SMB/CIFS Network Share Wizard
     */
    mountSmbShare(config: SmbConfig): Promise<MountWizardResult>;
    /**
     * Create Azure config in rclone
     */
    private createAzureConfig;
    /**
     * Test Azure connection
     */
    private testAzureConnection;
    /**
     * List all File Explorer mounts
     */
    listMounts(): Promise<Array<{
        name: string;
        type: string;
        path: string;
    }>>;
    /**
     * Unmount a drive
     */
    unmount(name: string): Promise<MountWizardResult>;
}
declare const _default: MountWizardService;
export default _default;
//# sourceMappingURL=mount-wizard-service.d.ts.map
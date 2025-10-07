export interface AzureStorageConfig {
    storageName: string;
    accountName: string;
    accountKey?: string;
    sasUrl?: string;
    containerName: string;
    mountPath: string;
    prefix?: string;
    endpointUrl?: string;
}
export interface AzureStorageMountInfo {
    remoteName: string;
    containerName: string;
    mountPath: string;
    status: 'mounted' | 'configured' | 'error';
    accountName: string;
}
export declare class AzureStorageMount {
    private configPath;
    constructor();
    private ensureConfigDirectory;
    /**
     * Configure Azure Blob Storage in rclone
     */
    configureAzureStorage(config: AzureStorageConfig): Promise<boolean>;
    /**
     * Mount Azure Blob Storage container
    */
    mountAzureStorage(config: AzureStorageConfig): Promise<boolean>;
    /**
     * List configured Azure storage remotes
     */
    listConfiguredAzureStorages(): Promise<string[]>;
    /**
     * Get mounted Azure storages
     */
    getMountedAzureStorages(): Promise<AzureStorageMountInfo[]>;
    /**
     * Unmount Azure storage
     */
    unmountAzureStorage(mountPath: string): Promise<boolean>;
    /**
     * Delete Azure storage configuration
     */
    deleteAzureStorage(storageName: string): Promise<boolean>;
    /**
     * Clean up orphaned Azure mounts (mounts without rclone config)
     */
    cleanupOrphanedMounts(): Promise<void>;
    /**
     * Test Azure storage access
     */
    private testAzureAccess;
    /**
     * Update rclone configuration
     */
    private updateRcloneConfig;
    /**
     * Get account name from config
     */
    private getAccountNameFromConfig;
    /**
     * List containers in Azure storage account
     */
    listContainers(accountName: string, accountKey: string): Promise<string[]>;
}
export default AzureStorageMount;
//# sourceMappingURL=azure-storage-mount.d.ts.map
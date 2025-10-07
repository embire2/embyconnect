export interface SimpleMountResult {
    success: boolean;
    message: string;
    mountPath?: string;
}
export declare class SimpleMountWizard {
    private mountPrefix;
    /**
     * List all available rclone remotes that can be mounted
     */
    listAvailableRemotes(): Promise<Array<{
        name: string;
        type: string;
    }>>;
    /**
     * Mount an existing rclone remote
     */
    mountExistingRemote(remoteName: string, displayName: string): Promise<SimpleMountResult>;
    /**
     * Create a new Google Drive remote with OAuth
     */
    createGoogleDriveRemote(name: string): Promise<SimpleMountResult>;
    /**
     * Unmount a drive
     */
    unmount(mountPath: string): Promise<SimpleMountResult>;
    /**
     * List all mounted drives
     */
    listMountedDrives(): Promise<Array<{
        name: string;
        path: string;
        type: string;
    }>>;
}
declare const _default: SimpleMountWizard;
export default _default;
//# sourceMappingURL=simple-mount-wizard.d.ts.map
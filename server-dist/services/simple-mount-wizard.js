"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SimpleMountWizard = void 0;
const child_process_1 = require("child_process");
const util_1 = require("util");
const logger_1 = require("../utils/logger");
const execAsync = (0, util_1.promisify)(child_process_1.exec);
class SimpleMountWizard {
    mountPrefix = 'file-explorer-';
    /**
     * List all available rclone remotes that can be mounted
     */
    async listAvailableRemotes() {
        try {
            const { stdout } = await execAsync('rclone listremotes');
            const remotes = stdout.split('\n')
                .filter(r => r.trim())
                .map(r => r.replace(':', ''));
            const result = [];
            for (const remote of remotes) {
                // Skip file-explorer prefixed remotes (they're internal)
                if (remote.startsWith(this.mountPrefix))
                    continue;
                // Try to determine type
                const { stdout: configShow } = await execAsync(`rclone config show ${remote} | grep "^type = " | cut -d' ' -f3`);
                const type = configShow.trim() || 'unknown';
                result.push({ name: remote, type });
            }
            return result;
        }
        catch (error) {
            logger_1.logger.error(`Failed to list remotes: ${error}`);
            return [];
        }
    }
    /**
     * Mount an existing rclone remote
     */
    async mountExistingRemote(remoteName, displayName) {
        try {
            // Create safe mount name
            const safeName = displayName.toLowerCase().replace(/[^a-z0-9-]/g, '-');
            const mountPath = `/mnt/${this.mountPrefix}${safeName}`;
            logger_1.logger.info(`Mounting existing remote ${remoteName} as ${displayName}`);
            // Create mount directory
            await execAsync(`mkdir -p ${mountPath}`);
            // Determine optimal mount settings based on remote type
            const { stdout: typeOutput } = await execAsync(`rclone config show ${remoteName} | grep "^type = " | cut -d' ' -f3`);
            const remoteType = typeOutput.trim();
            let mountCmd = '';
            if (remoteType === 'drive') {
                // Google Drive optimized settings
                mountCmd = `rclone mount ${remoteName}: ${mountPath} \
          --vfs-cache-mode full \
          --vfs-cache-max-size 10G \
          --vfs-cache-max-age 24h \
          --vfs-read-chunk-size 128M \
          --vfs-read-chunk-size-limit 2G \
          --buffer-size 256M \
          --drive-chunk-size 128M \
          --transfers 4 \
          --drive-pacer-min-sleep 10ms \
          --drive-pacer-burst 200 \
          --tpslimit 10 \
          --tpslimit-burst 10 \
          --daemon`;
            }
            else if (remoteType === 's3' || remoteType === 'azureblob') {
                // S3/Azure optimized settings
                mountCmd = `rclone mount ${remoteName}: ${mountPath} \
          --vfs-cache-mode writes \
          --vfs-cache-max-size 10G \
          --vfs-cache-max-age 24h \
          --vfs-read-chunk-size 128M \
          --buffer-size 128M \
          --transfers 8 \
          --checkers 16 \
          --daemon`;
            }
            else {
                // Generic settings
                mountCmd = `rclone mount ${remoteName}: ${mountPath} \
          --vfs-cache-mode full \
          --vfs-cache-max-size 10G \
          --daemon`;
            }
            // Execute mount
            await execAsync(mountCmd);
            // Verify mount succeeded
            await new Promise(resolve => setTimeout(resolve, 2000)); // Wait for mount
            const { stdout: checkMount } = await execAsync(`mount | grep "${mountPath}" || true`);
            if (!checkMount) {
                throw new Error('Mount failed - mount point not found');
            }
            logger_1.logger.info(`Successfully mounted ${remoteName} at ${mountPath}`);
            return {
                success: true,
                message: `Successfully mounted "${displayName}"!`,
                mountPath
            };
        }
        catch (error) {
            logger_1.logger.error(`Failed to mount ${remoteName}: ${error}`);
            return {
                success: false,
                message: `Failed to mount: ${error}`
            };
        }
    }
    /**
     * Create a new Google Drive remote with OAuth
     */
    async createGoogleDriveRemote(name) {
        try {
            const safeName = name.toLowerCase().replace(/[^a-z0-9-]/g, '-');
            const remoteName = `gdrive-${safeName}`;
            logger_1.logger.info(`Creating new Google Drive remote: ${remoteName}`);
            // Create the config using rclone's interactive mode
            const configScript = `
echo "${remoteName}"
echo "drive"
echo ""
echo ""
echo "1"
echo ""
echo ""
echo ""
echo ""
echo ""
echo "y"
echo "n"
echo "n"
`;
            const { stderr } = await execAsync(`echo '${configScript}' | rclone config create ${remoteName} drive 2>&1`);
            if (stderr && stderr.includes('Error')) {
                throw new Error(`Config creation failed: ${stderr}`);
            }
            // Now the remote is created but needs authorization
            return {
                success: true,
                message: `Google Drive remote created. To complete setup:\n\n1. Open terminal\n2. Run: rclone config reconnect ${remoteName}:\n3. Follow the authorization prompts\n4. Return here and mount the drive`,
                mountPath: undefined
            };
        }
        catch (error) {
            logger_1.logger.error(`Failed to create Google Drive remote: ${error}`);
            return {
                success: false,
                message: `Failed to create remote: ${error}`
            };
        }
    }
    /**
     * Unmount a drive
     */
    async unmount(mountPath) {
        try {
            await execAsync(`fusermount -u ${mountPath} 2>/dev/null || umount ${mountPath} 2>/dev/null || true`);
            await execAsync(`rmdir ${mountPath} 2>/dev/null || true`);
            logger_1.logger.info(`Unmounted: ${mountPath}`);
            return {
                success: true,
                message: 'Successfully unmounted drive'
            };
        }
        catch (error) {
            logger_1.logger.error(`Failed to unmount: ${error}`);
            return {
                success: false,
                message: `Failed to unmount: ${error}`
            };
        }
    }
    /**
     * List all mounted drives
     */
    async listMountedDrives() {
        try {
            const { stdout } = await execAsync('mount | grep "fuse.rclone" || true');
            const mounts = [];
            const lines = stdout.split('\n').filter(line => line.includes(this.mountPrefix));
            for (const line of lines) {
                const match = line.match(/^([^:]+):.*?\s+on\s+(\/mnt\/file-explorer-[^\s]+)/);
                if (match) {
                    const [, remoteName, mountPath] = match;
                    const name = mountPath.replace(`/mnt/${this.mountPrefix}`, '');
                    let type = 'unknown';
                    if (remoteName.includes('gdrive') || remoteName.includes('drive'))
                        type = 'Google Drive';
                    else if (remoteName.includes('s3'))
                        type = 'S3 Storage';
                    else if (remoteName.includes('azure'))
                        type = 'Azure Storage';
                    mounts.push({ name, path: mountPath, type });
                }
            }
            return mounts;
        }
        catch (error) {
            logger_1.logger.error(`Failed to list mounts: ${error}`);
            return [];
        }
    }
}
exports.SimpleMountWizard = SimpleMountWizard;
exports.default = new SimpleMountWizard();
//# sourceMappingURL=simple-mount-wizard.js.map
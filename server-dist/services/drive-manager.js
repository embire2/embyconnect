"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DriveManager = void 0;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const child_process_1 = require("child_process");
const util_1 = require("util");
const logger_1 = require("../utils/logger");
const google_drive_auth_1 = require("./google-drive-auth");
const execAsync = (0, util_1.promisify)(child_process_1.exec);
class DriveManager {
    staticDrives = [
        {
            path: '/mnt/emby-realitytv',
            name: 'Reality TV (Network)',
            type: 'network'
        }
    ];
    googleDriveAuth;
    db;
    constructor(db) {
        this.db = db;
        this.googleDriveAuth = new google_drive_auth_1.GoogleDriveAuth();
        this.initializeDrives();
    }
    async initializeDrives() {
        // Ensure static mount points exist
        for (const drive of this.staticDrives) {
            if (!fs_1.default.existsSync(drive.path)) {
                try {
                    await execAsync(`sudo mkdir -p ${drive.path}`);
                    logger_1.logger.info(`Created mount point: ${drive.path}`);
                }
                catch (error) {
                    logger_1.logger.error(`Failed to create mount point ${drive.path}:`, error);
                }
            }
        }
        if (this.db) {
            const customConfigs = this.getCustomDriveConfigs();
            for (const drive of customConfigs) {
                if (!fs_1.default.existsSync(drive.path)) {
                    try {
                        await fs_1.default.promises.mkdir(drive.path, { recursive: true });
                        logger_1.logger.info(`Created custom drive directory: ${drive.path}`);
                    }
                    catch (error) {
                        logger_1.logger.error(`Failed to create custom drive directory ${drive.path}:`, error);
                    }
                }
            }
        }
    }
    /**
     * Dynamically discover all mounted drives including Google Drive mounts
     */
    async discoverMountedDrives() {
        const allDrives = [...this.staticDrives];
        try {
            // Find all rclone mounts (Google Drive and other cloud storage)
            const { stdout: rcloneMounts } = await execAsync('mount | grep "rclone\\|fuse.rclone"').catch(() => ({ stdout: '' }));
            const rcloneLines = rcloneMounts.split('\n').filter(line => line.trim());
            for (const line of rcloneLines) {
                // Parse mount line: "remote:path on /mnt/path type fuse.rclone ..."
                const match = line.match(/^([^:]+):([^\s]*)\s+on\s+(\S+)\s+type/);
                if (match) {
                    const [, remoteName, remotePath, mountPath] = match;
                    // Skip if already in static drives
                    if (allDrives.find(d => d.path === mountPath))
                        continue;
                    // Determine friendly name
                    let friendlyName = remoteName;
                    if (remoteName.startsWith('gdrive-')) {
                        friendlyName = remoteName.replace('gdrive-', '').replace(/-/g, ' ');
                        friendlyName = friendlyName.charAt(0).toUpperCase() + friendlyName.slice(1);
                        friendlyName += ' (Google Drive)';
                    }
                    if (remotePath) {
                        friendlyName += ` - ${remotePath}`;
                    }
                    allDrives.push({
                        path: mountPath,
                        name: friendlyName,
                        type: 'gdrive'
                    });
                }
            }
            // Find other network mounts (CIFS/SMB)
            const { stdout: networkMounts } = await execAsync('mount | grep "type cifs"').catch(() => ({ stdout: '' }));
            const networkLines = networkMounts.split('\n').filter(line => line.trim());
            for (const line of networkLines) {
                const match = line.match(/^\/\/([^\s]+)\s+on\s+(\S+)\s+type\s+cifs/);
                if (match) {
                    const [, share, mountPath] = match;
                    // Skip if already tracked
                    if (allDrives.find(d => d.path === mountPath))
                        continue;
                    const shareName = share.split('/').pop() || share;
                    allDrives.push({
                        path: mountPath,
                        name: `${shareName} (Network)`,
                        type: 'network'
                    });
                }
            }
        }
        catch (error) {
            logger_1.logger.error('Failed to discover mounted drives:', error);
        }
        // Append custom drives from database (if any)
        if (this.db) {
            try {
                const customDrives = this.getCustomDriveConfigs();
                for (const custom of customDrives) {
                    if (!allDrives.find(d => d.path === custom.path)) {
                        allDrives.push(custom);
                    }
                }
            }
            catch (error) {
                logger_1.logger.error('Failed to load custom drive configurations:', error);
            }
        }
        return allDrives;
    }
    async getDriveInfo(drivePath) {
        try {
            const allDrives = await this.discoverMountedDrives();
            const driveConfig = allDrives.find(d => d.path === drivePath);
            if (!driveConfig) {
                logger_1.logger.warn(`Drive configuration not found for path: ${drivePath}`);
                return null;
            }
            // Check if drive is mounted
            const isMounted = await this.isDriveMounted(drivePath);
            if (!isMounted) {
                return {
                    path: driveConfig.path,
                    name: driveConfig.name,
                    type: driveConfig.type,
                    totalSpace: 0,
                    freeSpace: 0,
                    usedSpace: 0,
                    percentUsed: 0,
                    isMounted: false,
                    isWritable: false
                };
            }
            // Get disk space info using df command
            let totalSpace = 0;
            let usedSpace = 0;
            let freeSpace = 0;
            let percentUsed = 0;
            try {
                const { stdout } = await execAsync(`df -B1 ${drivePath} | tail -1`);
                const parts = stdout.trim().split(/\s+/);
                totalSpace = parseInt(parts[1]) || 0;
                usedSpace = parseInt(parts[2]) || 0;
                freeSpace = parseInt(parts[3]) || 0;
                percentUsed = parseInt(parts[4]?.replace('%', '')) || 0;
            }
            catch (error) {
                logger_1.logger.debug(`df command failed for ${drivePath}, treating as unmounted:`, error);
            }
            // Check if drive is writable
            const isWritable = await this.isDriveWritable(drivePath);
            return {
                path: driveConfig.path,
                name: driveConfig.name,
                type: driveConfig.type,
                totalSpace,
                freeSpace,
                usedSpace,
                percentUsed,
                isMounted,
                isWritable
            };
        }
        catch (error) {
            logger_1.logger.error(`Failed to get drive info for ${drivePath}:`, error);
            return null;
        }
    }
    async getAllDrives() {
        const driveInfos = [];
        const allDrives = await this.discoverMountedDrives();
        for (const drive of allDrives) {
            const info = await this.getDriveInfo(drive.path);
            if (info) {
                driveInfos.push(info);
            }
        }
        // Sort drives: mounted first, then by type (network, gdrive, local, custom), then by name
        driveInfos.sort((a, b) => {
            if (a.isMounted !== b.isMounted)
                return b.isMounted ? 1 : -1;
            if (a.type !== b.type) {
                const typeOrder = { network: 0, gdrive: 1, local: 2, custom: 3 };
                const aOrder = typeOrder[a.type] ?? 99;
                const bOrder = typeOrder[b.type] ?? 99;
                return aOrder - bOrder;
            }
            return a.name.localeCompare(b.name);
        });
        return driveInfos;
    }
    getCustomDriveConfigs() {
        if (!this.db) {
            return [];
        }
        const customDrives = this.db.getCustomDrives();
        return customDrives.map((drive) => ({
            path: drive.path,
            name: drive.name,
            type: drive.type || 'custom'
        }));
    }
    async mountWithCommand(command) {
        logger_1.logger.info(`[DriveManager] Executing mount command: ${command}`);
        try {
            const { stdout, stderr } = await execAsync(command);
            if (stderr && stderr.trim().length > 0) {
                logger_1.logger.warn(`[DriveManager] Mount command stderr: ${stderr}`);
            }
            return { success: true, stdout, stderr };
        }
        catch (error) {
            logger_1.logger.error('[DriveManager] Mount command failed', error);
            return {
                success: false,
                stdout: error?.stdout || '',
                stderr: error?.stderr || error?.message || 'Mount command failed'
            };
        }
    }
    async removeDirectory(targetPath) {
        try {
            if (!fs_1.default.existsSync(targetPath)) {
                logger_1.logger.info(`[DriveManager] Directory ${targetPath} does not exist, skipping removal`);
                return true;
            }
            await fs_1.default.promises.rm(targetPath, { recursive: true, force: true });
            logger_1.logger.info(`[DriveManager] Removed directory ${targetPath}`);
            return true;
        }
        catch (error) {
            logger_1.logger.error(`[DriveManager] Failed to remove directory ${targetPath}:`, error);
            return false;
        }
    }
    async listDirectories(drivePath, relativePath = '') {
        const resolvedDrive = path_1.default.resolve(drivePath);
        const sanitizedRelative = relativePath
            ? relativePath.replace(/^[\\/]+/, '').split(path_1.default.sep).filter(segment => segment && segment !== '..').join(path_1.default.sep)
            : '';
        const targetPath = sanitizedRelative ? path_1.default.resolve(path_1.default.join(resolvedDrive, sanitizedRelative)) : resolvedDrive;
        if (!targetPath.startsWith(resolvedDrive)) {
            throw new Error('Requested path falls outside of the drive root');
        }
        const directories = [];
        try {
            const dirents = await fs_1.default.promises.readdir(targetPath, { withFileTypes: true });
            for (const dirent of dirents) {
                if (!dirent.isDirectory())
                    continue;
                if (dirent.name === '.' || dirent.name === '..')
                    continue;
                const fullPath = path_1.default.join(targetPath, dirent.name);
                const relativeChildPath = path_1.default.relative(resolvedDrive, fullPath);
                let hasSubdirectories = false;
                try {
                    const childEntries = await fs_1.default.promises.readdir(fullPath, { withFileTypes: true });
                    hasSubdirectories = childEntries.some(child => child.isDirectory());
                }
                catch (error) {
                    logger_1.logger.debug(`Unable to inspect child directories for ${fullPath}:`, error);
                }
                directories.push({
                    name: dirent.name,
                    fullPath,
                    relativePath: relativeChildPath,
                    hasSubdirectories
                });
            }
            directories.sort((a, b) => a.name.localeCompare(b.name));
        }
        catch (error) {
            logger_1.logger.error(`Failed to list directories for ${targetPath}:`, error);
            throw error;
        }
        const breadcrumbs = [];
        const rootName = path_1.default.basename(resolvedDrive) || resolvedDrive;
        breadcrumbs.push({ name: rootName, relativePath: '' });
        if (sanitizedRelative) {
            const segments = sanitizedRelative.split(path_1.default.sep);
            let current = '';
            for (const segment of segments) {
                current = current ? path_1.default.join(current, segment) : segment;
                breadcrumbs.push({ name: segment, relativePath: current });
            }
        }
        return {
            basePath: resolvedDrive,
            currentPath: targetPath,
            relativePath: sanitizedRelative,
            directories,
            breadcrumbs
        };
    }
    async isDriveMounted(drivePath) {
        try {
            const { stdout } = await execAsync(`mount | grep "${drivePath}"`);
            return stdout.trim().length > 0;
        }
        catch {
            // grep returns non-zero if no match found
            return false;
        }
    }
    async isDriveWritable(drivePath) {
        try {
            const testFile = path_1.default.join(drivePath, '.write_test');
            fs_1.default.writeFileSync(testFile, 'test');
            fs_1.default.unlinkSync(testFile);
            return true;
        }
        catch {
            return false;
        }
    }
    async findExistingShowDirectory(showName) {
        const allDrives = await this.discoverMountedDrives();
        for (const drive of allDrives) {
            const driveInfo = await this.getDriveInfo(drive.path);
            if (!driveInfo?.isMounted)
                continue;
            try {
                // Check if show directory exists on this drive
                const showPath = path_1.default.join(drive.path, showName);
                if (fs_1.default.existsSync(showPath) && fs_1.default.statSync(showPath).isDirectory()) {
                    logger_1.logger.info(`Found existing show directory: ${showPath}`);
                    return {
                        drive: drive.path,
                        path: showPath
                    };
                }
            }
            catch (error) {
                logger_1.logger.error(`Error checking for show directory on ${drive.path}:`, error);
            }
        }
        return null;
    }
    async createShowDirectory(drivePath, showName) {
        const showPath = path_1.default.join(drivePath, showName);
        if (!fs_1.default.existsSync(showPath)) {
            fs_1.default.mkdirSync(showPath, { recursive: true });
            logger_1.logger.info(`Created show directory: ${showPath}`);
        }
        return showPath;
    }
    formatBytes(bytes) {
        if (bytes === 0)
            return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    }
    async mountGoogleDrive() {
        try {
            // Check if already mounted
            const isMounted = await this.isDriveMounted('/mnt/gdrive-crime');
            if (isMounted) {
                logger_1.logger.info('Google Drive is already mounted');
                return true;
            }
            // Try to mount using rclone
            const mountCmd = `rclone mount gdrive-crime:EmbyLibraryLive/Crime /mnt/gdrive-crime --allow-other --allow-non-empty --daemon --vfs-cache-mode writes --vfs-cache-max-size 10G`;
            await execAsync(mountCmd);
            // Wait a moment for mount to complete
            await new Promise(resolve => setTimeout(resolve, 2000));
            // Verify mount
            const mounted = await this.isDriveMounted('/mnt/gdrive-crime');
            if (mounted) {
                logger_1.logger.info('Successfully mounted Google Drive');
                return true;
            }
            return false;
        }
        catch (error) {
            logger_1.logger.error('Failed to mount Google Drive:', error);
            return false;
        }
    }
    async unmountDrive(drivePath) {
        try {
            await execAsync(`fusermount -u ${drivePath}`);
            logger_1.logger.info(`Unmounted drive: ${drivePath}`);
            return true;
        }
        catch (error) {
            logger_1.logger.error(`Failed to unmount drive ${drivePath}:`, error);
            return false;
        }
    }
    async getDriveForShow(showName) {
        // First check if show already exists on any drive
        const existing = await this.findExistingShowDirectory(showName);
        if (existing) {
            return existing.drive;
        }
        // If not found, return the drive with most free space
        const drives = await this.getAllDrives();
        const availableDrives = drives.filter(d => d.isMounted && d.isWritable);
        if (availableDrives.length === 0) {
            throw new Error('No writable drives available');
        }
        // Sort by free space and return the one with most space
        availableDrives.sort((a, b) => b.freeSpace - a.freeSpace);
        return availableDrives[0].path;
    }
    // Google Drive Authentication Methods
    async setupGoogleDriveWithServiceAccount(serviceAccountPath) {
        return await this.googleDriveAuth.setupWithServiceAccount(serviceAccountPath);
    }
    async setupGoogleDriveOAuth(email) {
        return await this.googleDriveAuth.setupWithOAuth({ email, password: '', remoteName: 'gdrive-crime' });
    }
    async completeGoogleDriveAuth(authCode) {
        return await this.googleDriveAuth.completeOAuthWithCode('gdrive-crime', authCode);
    }
    async setupGoogleDriveWithToken(token, clientId, clientSecret) {
        return await this.googleDriveAuth.setupWithExistingToken('gdrive-crime', token, clientId, clientSecret);
    }
    async mountGoogleDriveWithAuth() {
        return await this.googleDriveAuth.mountDrive('gdrive-crime', '/mnt/gdrive-crime', 'EmbyLibraryLive/Crime');
    }
    getGoogleDriveInstructions() {
        return this.googleDriveAuth.getServiceAccountInstructions();
    }
}
exports.DriveManager = DriveManager;
//# sourceMappingURL=drive-manager.js.map
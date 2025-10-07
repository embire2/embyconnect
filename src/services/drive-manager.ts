import fs from 'fs';
import path from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';
import { logger } from '../utils/logger';
import { GoogleDriveAuth } from './google-drive-auth';
import { DatabaseService, CustomDrive } from './database';

const execAsync = promisify(exec);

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

export class DriveManager {
  private staticDrives: DriveConfig[] = [
    {
      path: '/mnt/emby-realitytv',
      name: 'Reality TV (Network)',
      type: 'network'
    }
  ];
  private googleDriveAuth: GoogleDriveAuth;
  private db?: DatabaseService;

  constructor(db?: DatabaseService) {
    this.db = db;
    this.googleDriveAuth = new GoogleDriveAuth();
    this.initializeDrives();
  }

  private async initializeDrives(): Promise<void> {
    // Ensure static mount points exist
    for (const drive of this.staticDrives) {
      if (!fs.existsSync(drive.path)) {
        try {
          await execAsync(`sudo mkdir -p ${drive.path}`);
          logger.info(`Created mount point: ${drive.path}`);
        } catch (error) {
          logger.error(`Failed to create mount point ${drive.path}:`, error);
        }
      }
    }

    if (this.db) {
      const customConfigs = await this.getCustomDriveConfigs();
      for (const drive of customConfigs) {
        if (!fs.existsSync(drive.path)) {
          try {
            await fs.promises.mkdir(drive.path, { recursive: true });
            logger.info(`Created custom drive directory: ${drive.path}`);
          } catch (error) {
            logger.error(`Failed to create custom drive directory ${drive.path}:`, error);
          }
        }
      }
    }
  }

  /**
   * Dynamically discover all mounted drives including Google Drive mounts
   */
  private async discoverMountedDrives(): Promise<DriveConfig[]> {
    const allDrives: DriveConfig[] = [...this.staticDrives];
    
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
          if (allDrives.find(d => d.path === mountPath)) continue;
          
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
          if (allDrives.find(d => d.path === mountPath)) continue;
          
          const shareName = share.split('/').pop() || share;
          allDrives.push({
            path: mountPath,
            name: `${shareName} (Network)`,
            type: 'network'
          });
        }
      }
    } catch (error) {
      logger.error('Failed to discover mounted drives:', error);
    }

    // Append custom drives from database (if any)
    if (this.db) {
      try {
        const customDrives = await this.getCustomDriveConfigs();
        for (const custom of customDrives) {
          if (!allDrives.find(d => d.path === custom.path)) {
            allDrives.push(custom);
          }
        }
      } catch (error) {
        logger.error('Failed to load custom drive configurations:', error);
      }
    }

    return allDrives;
  }

  public async getDriveInfo(drivePath: string): Promise<DriveInfo | null> {
    try {
      const allDrives = await this.discoverMountedDrives();
      const driveConfig = allDrives.find(d => d.path === drivePath);
      if (!driveConfig) {
        logger.warn(`Drive configuration not found for path: ${drivePath}`);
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
      } catch (error) {
        logger.debug(`df command failed for ${drivePath}, treating as unmounted:`, error);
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
    } catch (error) {
      logger.error(`Failed to get drive info for ${drivePath}:`, error);
      return null;
    }
  }

  public async getAllDrives(): Promise<DriveInfo[]> {
    const driveInfos: DriveInfo[] = [];
    const allDrives = await this.discoverMountedDrives();
    
    for (const drive of allDrives) {
      const info = await this.getDriveInfo(drive.path);
      if (info) {
        driveInfos.push(info);
      }
    }

    // Sort drives: mounted first, then by type (network, gdrive, local, custom), then by name
    driveInfos.sort((a, b) => {
      if (a.isMounted !== b.isMounted) return b.isMounted ? 1 : -1;
      if (a.type !== b.type) {
        const typeOrder: Record<string, number> = { network: 0, gdrive: 1, local: 2, custom: 3 };
        const aOrder = typeOrder[a.type] ?? 99;
        const bOrder = typeOrder[b.type] ?? 99;
        return aOrder - bOrder;
      }
      return a.name.localeCompare(b.name);
    });

    return driveInfos;
  }

  private async getCustomDriveConfigs(): Promise<DriveConfig[]> {
    if (!this.db) {
      return [];
    }

    const customDrives = await this.db.getCustomDrives();
    return customDrives.map((drive: CustomDrive) => ({
      path: drive.path,
      name: drive.name,
      type: drive.type || 'custom'
    }));
  }

  public async mountWithCommand(command: string): Promise<{ success: boolean; stdout: string; stderr: string }> {
    logger.info(`[DriveManager] Executing mount command: ${command}`);
    try {
      const { stdout, stderr } = await execAsync(command);
      if (stderr && stderr.trim().length > 0) {
        logger.warn(`[DriveManager] Mount command stderr: ${stderr}`);
      }
      return { success: true, stdout, stderr };
    } catch (error: unknown) {
      const stderr = typeof error === 'object' && error !== null && 'stderr' in error && typeof (error as { stderr?: unknown }).stderr === 'string'
        ? (error as { stderr: string }).stderr
        : '';
      const stdout = typeof error === 'object' && error !== null && 'stdout' in error && typeof (error as { stdout?: unknown }).stdout === 'string'
        ? (error as { stdout: string }).stdout
        : '';
      const message = error instanceof Error ? error.message : 'Mount command failed';
      logger.error('[DriveManager] Mount command failed', error);
      return {
        success: false,
        stdout,
        stderr: stderr || message
      };
    }
  }

  public async removeDirectory(targetPath: string): Promise<boolean> {
    try {
      if (!fs.existsSync(targetPath)) {
        logger.info(`[DriveManager] Directory ${targetPath} does not exist, skipping removal`);
        return true;
      }

      await fs.promises.rm(targetPath, { recursive: true, force: true });
      logger.info(`[DriveManager] Removed directory ${targetPath}`);
      return true;
    } catch (error) {
      logger.error(`[DriveManager] Failed to remove directory ${targetPath}:`, error);
      return false;
    }
  }

  public async listDirectories(drivePath: string, relativePath: string = ''): Promise<DirectoryListing> {
    const resolvedDrive = path.resolve(drivePath);
    const sanitizedRelative = relativePath
      ? relativePath.replace(/^[\\/]+/, '').split(path.sep).filter(segment => segment && segment !== '..').join(path.sep)
      : '';

    const targetPath = sanitizedRelative ? path.resolve(path.join(resolvedDrive, sanitizedRelative)) : resolvedDrive;

    if (!targetPath.startsWith(resolvedDrive)) {
      throw new Error('Requested path falls outside of the drive root');
    }

    const directories: DirectoryEntry[] = [];

    try {
      const dirents = await fs.promises.readdir(targetPath, { withFileTypes: true });

      for (const dirent of dirents) {
        if (!dirent.isDirectory()) continue;
        if (dirent.name === '.' || dirent.name === '..') continue;

        const fullPath = path.join(targetPath, dirent.name);
        const relativeChildPath = path.relative(resolvedDrive, fullPath);

        let hasSubdirectories = false;
        try {
          const childEntries = await fs.promises.readdir(fullPath, { withFileTypes: true });
          hasSubdirectories = childEntries.some(child => child.isDirectory());
        } catch (error) {
          logger.debug(`Unable to inspect child directories for ${fullPath}:`, error);
        }

        directories.push({
          name: dirent.name,
          fullPath,
          relativePath: relativeChildPath,
          hasSubdirectories
        });
      }

      directories.sort((a, b) => a.name.localeCompare(b.name));
    } catch (error) {
      logger.error(`Failed to list directories for ${targetPath}:`, error);
      throw error;
    }

    const breadcrumbs: BreadcrumbEntry[] = [];
    const rootName = path.basename(resolvedDrive) || resolvedDrive;
    breadcrumbs.push({ name: rootName, relativePath: '' });

    if (sanitizedRelative) {
      const segments = sanitizedRelative.split(path.sep);
      let current = '';
      for (const segment of segments) {
        current = current ? path.join(current, segment) : segment;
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

  private async isDriveMounted(drivePath: string): Promise<boolean> {
    try {
      const { stdout } = await execAsync(`mount | grep "${drivePath}"`);
      return stdout.trim().length > 0;
    } catch {
      // grep returns non-zero if no match found
      return false;
    }
  }

  private async isDriveWritable(drivePath: string): Promise<boolean> {
    try {
      const testFile = path.join(drivePath, '.write_test');
      fs.writeFileSync(testFile, 'test');
      fs.unlinkSync(testFile);
      return true;
    } catch {
      return false;
    }
  }

  public async findExistingShowDirectory(showName: string): Promise<{ drive: string; path: string } | null> {
    const allDrives = await this.discoverMountedDrives();
    for (const drive of allDrives) {
      const driveInfo = await this.getDriveInfo(drive.path);
      if (!driveInfo?.isMounted) continue;

      try {
        // Check if show directory exists on this drive
        const showPath = path.join(drive.path, showName);
        if (fs.existsSync(showPath) && fs.statSync(showPath).isDirectory()) {
          logger.info(`Found existing show directory: ${showPath}`);
          return {
            drive: drive.path,
            path: showPath
          };
        }
      } catch (error) {
        logger.error(`Error checking for show directory on ${drive.path}:`, error);
      }
    }

    return null;
  }

  public async createShowDirectory(drivePath: string, showName: string): Promise<string> {
    const showPath = path.join(drivePath, showName);
    
    if (!fs.existsSync(showPath)) {
      fs.mkdirSync(showPath, { recursive: true });
      logger.info(`Created show directory: ${showPath}`);
    }

    return showPath;
  }

  public formatBytes(bytes: number): string {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }

  public async mountGoogleDrive(): Promise<boolean> {
    try {
      // Check if already mounted
      const isMounted = await this.isDriveMounted('/mnt/gdrive-crime');
      if (isMounted) {
        logger.info('Google Drive is already mounted');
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
        logger.info('Successfully mounted Google Drive');
        return true;
      }

      return false;
    } catch (error) {
      logger.error('Failed to mount Google Drive:', error);
      return false;
    }
  }

  public async unmountDrive(drivePath: string): Promise<boolean> {
    try {
      await execAsync(`fusermount -u ${drivePath}`);
      logger.info(`Unmounted drive: ${drivePath}`);
      return true;
    } catch (error) {
      logger.error(`Failed to unmount drive ${drivePath}:`, error);
      return false;
    }
  }

  public async getDriveForShow(showName: string): Promise<string> {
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
  
  public async setupGoogleDriveWithServiceAccount(serviceAccountPath: string): Promise<boolean> {
    return await this.googleDriveAuth.setupWithServiceAccount(serviceAccountPath);
  }

  public async setupGoogleDriveOAuth(email: string): Promise<{ success: boolean; authUrl?: string; message?: string }> {
    return await this.googleDriveAuth.setupWithOAuth({ email, password: '', remoteName: 'gdrive-crime' });
  }

  public async completeGoogleDriveAuth(authCode: string): Promise<boolean> {
    return await this.googleDriveAuth.completeOAuthWithCode('gdrive-crime', authCode);
  }

  public async setupGoogleDriveWithToken(token: string, clientId?: string, clientSecret?: string): Promise<boolean> {
    return await this.googleDriveAuth.setupWithExistingToken('gdrive-crime', token, clientId, clientSecret);
  }

  public async mountGoogleDriveWithAuth(): Promise<boolean> {
    return await this.googleDriveAuth.mountDrive('gdrive-crime', '/mnt/gdrive-crime', 'EmbyLibraryLive/Crime');
  }

  public getGoogleDriveInstructions(): string {
    return this.googleDriveAuth.getServiceAccountInstructions();
  }
}

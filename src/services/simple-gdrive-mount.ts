import { exec } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';
import { logger } from '../utils/logger';
import { EventEmitter } from 'events';

const execAsync = promisify(exec);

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

// Global session storage that persists across class instances
const globalAuthSessions: Map<string, DriveAuthSession> = new Map();

export class SimpleGoogleDriveMount extends EventEmitter {
  private configPath: string = path.join(process.env.HOME || '/root', '.config/rclone/rclone.conf');
  private authSessions: Map<string, DriveAuthSession> = globalAuthSessions;
  private mountedDrives: Map<string, SimpleDriveConfig> = new Map();

  constructor() {
    super();
    this.ensureConfigDirectory();
    this.loadMountedDrives();
  }

  private ensureConfigDirectory(): void {
    const configDir = path.dirname(this.configPath);
    if (!fs.existsSync(configDir)) {
      fs.mkdirSync(configDir, { recursive: true });
    }
  }

  private async loadMountedDrives(): Promise<void> {
    try {
      // Check existing mounts from the system
      const { stdout } = await execAsync('mount | grep "rclone\\|fuse.rclone"').catch(() => ({ stdout: '' }));
      const lines = stdout.split('\n').filter(line => line.trim());
      
      for (const line of lines) {
        const match = line.match(/^(\S+):.*?\s+on\s+(\S+)\s+/);
        if (match) {
          const [, remote, mountPath] = match;
          const driveName = remote.split(':')[0];
          this.mountedDrives.set(driveName, {
            driveName,
            mountPath,
            driveFolder: remote.split(':')[1] || ''
          });
        }
      }
    } catch (error) {
      logger.error('Failed to load mounted drives:', error);
    }
  }

  /**
   * Start OAuth authentication flow using rclone's built-in OAuth app
   * This doesn't require the user to create their own Google Cloud project
   */
  public async startAuthentication(driveName: string): Promise<DriveAuthSession> {
    try {
      const sessionId = this.generateSessionId();
      const remoteName = `gdrive-${driveName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
      
      logger.info(`Starting simplified Google Drive authentication for ${remoteName}`);

      // Use rclone authorize command which handles the OAuth flow properly
      const authUrl = await this.startRcloneAuthorization(remoteName);
      
      const session: DriveAuthSession = {
        sessionId,
        authUrl,
        remoteName,
        status: 'pending',
        expiresAt: new Date(Date.now() + 10 * 60 * 1000) // 10 minute expiry
      };

      this.authSessions.set(sessionId, session);
      
      // Don't set up cleanup timer if one already exists
      if (globalAuthSessions.size <= 1) {
        // Clean up expired sessions periodically
        setTimeout(() => this.cleanupExpiredSessions(), 60000);
      }

      return session;
    } catch (error) {
      logger.error('Failed to start authentication:', error);
      throw new Error('Failed to start Google Drive authentication');
    }
  }

  /**
   * Start rclone authorization process
   */
  private async startRcloneAuthorization(remoteName: string): Promise<string> {
    try {
      logger.info(`Starting rclone authorization for ${remoteName}`);
      
      // First, create a basic config entry for the remote
      const basicConfig = `[${remoteName}]
type = drive
scope = drive

`;
      await this.updateRcloneConfig(remoteName, basicConfig);
      
      // Use rclone's built-in web auth which handles the modern OAuth flow
      // This will return instructions for the user
      const authInstructions = `Please follow these steps to authenticate:

1. Open a terminal on your LOCAL computer (not on the server)
2. Run this command:
   rclone authorize "drive" "eyJzY29wZSI6ImRyaXZlIn0"
3. Your browser will open to authenticate with Google
4. After authenticating, you'll see a code in your terminal
5. Copy the ENTIRE output (it starts with {"access_token") and paste it back here`;
      
      logger.info('Generated authorization instructions for user');
      return authInstructions;
    } catch (error) {
      logger.error('Failed to start rclone authorization:', error);
      throw error;
    }
  }


  /**
   * Complete authentication with the authorization token
   */
  public async completeAuthentication(sessionId: string, authToken: string): Promise<{ success: boolean; remoteName?: string }> {
    const session = this.authSessions.get(sessionId);
    if (!session) {
      logger.error(`Session not found: ${sessionId}`);
      logger.error('Available sessions:', Array.from(this.authSessions.keys()));
      throw new Error('Invalid or expired session. Please start the authentication process again.');
    }

    try {
      logger.info(`Completing authentication for ${session.remoteName}`);
      logger.info(`Token received (first 100 chars): ${authToken.substring(0, 100)}`);
      
      // Parse the token JSON if it's a string
      let tokenData;
      try {
        // Remove any whitespace and parse the JSON
        const cleanToken = authToken.trim();
        tokenData = JSON.parse(cleanToken);
        
        // Validate token structure
        if (!tokenData.access_token || !tokenData.refresh_token) {
          throw new Error('Token missing required fields (access_token or refresh_token)');
        }
        
        logger.info('Successfully parsed and validated token data');
        logger.info(`Token has access_token: ${!!tokenData.access_token}, refresh_token: ${!!tokenData.refresh_token}`);
      } catch (e) {
        logger.error('Failed to parse token data:', e);
        logger.error('Full token received:', authToken);
        throw new Error('Invalid token format. Please paste the entire JSON output (starts with {"access_token"...})');
      }
      
      // Write the config with the token
      const config = `[${session.remoteName}]
type = drive
scope = drive
token = ${JSON.stringify(tokenData)}
team_drive = 

`;
      
      logger.info(`Writing config for ${session.remoteName}`);
      await this.updateRcloneConfig(session.remoteName, config);
      
      // Test the configuration with more detailed error handling
      logger.info(`Testing drive access for ${session.remoteName}`);
      const success = await this.testDriveAccess(session.remoteName);
      
      if (success) {
        session.status = 'authenticated';
        logger.info(`Successfully authenticated ${session.remoteName}`);
        return { success: true, remoteName: session.remoteName };
      } else {
        session.status = 'failed';
        logger.error(`Failed to verify drive access for ${session.remoteName}`);
        
        // Try to get more details about why it failed
        const { stdout, stderr } = await execAsync(`rclone lsd ${session.remoteName}: 2>&1`).catch(e => ({ 
          stdout: '', 
          stderr: e.message 
        }));
        logger.error('Drive test output:', stdout);
        logger.error('Drive test error:', stderr);
        
        return { success: false };
      }
    } catch (error) {
      logger.error('Authentication completion failed:', error);
      session.status = 'failed';
      throw error; // Re-throw to provide better error to client
    }
  }


  /**
   * Mount a configured Google Drive
   */
  public async mountDrive(config: SimpleDriveConfig): Promise<boolean> {
    try {
      const { driveName, mountPath, driveFolder = '' } = config;
      // If driveName already starts with gdrive-, don't add it again
      const remoteName = driveName.startsWith('gdrive-') 
        ? driveName 
        : `gdrive-${driveName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;

      logger.info(`Mounting drive: ${driveName} as remote: ${remoteName} at ${mountPath}`);

      // Check if drive is configured
      const isConfigured = await this.testDriveAccess(remoteName);
      if (!isConfigured) {
        throw new Error(`Drive ${remoteName} is not configured. Please authenticate first.`);
      }

      // Check if already mounted
      const { stdout: mountCheck } = await execAsync(`mount | grep "${mountPath}"`).catch(() => ({ stdout: '' }));
      if (mountCheck) {
        logger.info(`Drive already mounted at ${mountPath}`);
        return true;
      }

      // Create mount point
      if (!fs.existsSync(mountPath)) {
        await execAsync(`sudo mkdir -p ${mountPath}`);
        await execAsync(`sudo chmod 777 ${mountPath}`);
      }

      // Mount with rclone
      const mountSource = driveFolder ? `${remoteName}:${driveFolder}` : `${remoteName}:`;
      const mountCmd = [
        'rclone', 'mount', mountSource, mountPath,
        '--daemon',
        '--vfs-cache-mode', 'writes',
        '--vfs-cache-max-size', '10G',
        '--vfs-cache-max-age', '24h',
        '--poll-interval', '30s',
        '--dir-cache-time', '5m',
        '--buffer-size', '32M',
        '--use-mmap',
        '--transfers', '4',
        '--checkers', '8',
        '--log-file', `/var/log/rclone-${driveName}.log`,
        '--log-level', 'INFO'
      ];

      // Add allow-other only if running as root
      const { stdout: whoami } = await execAsync('whoami');
      if (whoami.trim() === 'root') {
        mountCmd.splice(3, 0, '--allow-other');
      }

      await execAsync(mountCmd.join(' '));

      // Wait for mount to stabilize
      await new Promise(resolve => setTimeout(resolve, 3000));

      // Verify mount
      const { stdout: verifyMount } = await execAsync(`mount | grep "${mountPath}"`).catch(() => ({ stdout: '' }));
      if (verifyMount) {
        logger.info(`Successfully mounted ${driveName} at ${mountPath}`);
        this.mountedDrives.set(driveName, config);
        this.emit('drive-mounted', config);
        return true;
      }

      return false;
    } catch (error) {
      logger.error(`Failed to mount drive: ${(error as Error).message}`);
      throw error;
    }
  }

  /**
   * Unmount a drive
   */
  public async unmountDrive(mountPath: string): Promise<boolean> {
    try {
      // Try fusermount first (preferred)
      await execAsync(`fusermount -u ${mountPath}`).catch(async () => {
        // Fallback to umount
        await execAsync(`sudo umount ${mountPath}`);
      });

      logger.info(`Unmounted drive at ${mountPath}`);
      
      // Remove from mounted drives
      for (const [name, config] of this.mountedDrives.entries()) {
        if (config.mountPath === mountPath) {
          this.mountedDrives.delete(name);
          this.emit('drive-unmounted', config);
          break;
        }
      }

      return true;
    } catch (error) {
      logger.error(`Failed to unmount drive: ${(error as Error).message}`);
      return false;
    }
  }

  /**
   * List all configured Google Drive remotes
   */
  public async listConfiguredDrives(): Promise<string[]> {
    try {
      const { stdout } = await execAsync('rclone listremotes');
      return stdout.split('\n')
        .filter(line => line.trim())
        .map(line => line.replace(':', ''))
        .filter(name => name.startsWith('gdrive-'));
    } catch (error) {
      logger.error('Failed to list configured drives:', error);
      return [];
    }
  }

  /**
   * Delete a configured Google Drive remote
   */
  public async deleteDrive(driveName: string): Promise<boolean> {
    try {
      logger.info(`Attempting to delete drive configuration: ${driveName}`);
      
      // First, check if the drive is mounted and unmount if necessary
      const mountedDrives = this.getMountedDrives();
      const mountedDrive = mountedDrives.find(d => {
        const remoteName = `gdrive-${d.driveName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
        return remoteName === driveName || d.driveName === driveName;
      });
      
      if (mountedDrive) {
        logger.info(`Drive ${driveName} is mounted at ${mountedDrive.mountPath}, unmounting first`);
        const unmounted = await this.unmountDrive(mountedDrive.mountPath);
        if (!unmounted) {
          logger.warn(`Failed to unmount drive ${driveName}, continuing with deletion anyway`);
        }
      }

      // Ensure we have the correct remote name format
      const remoteName = driveName.startsWith('gdrive-') ? driveName : `gdrive-${driveName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
      
      // Delete the rclone configuration
      const { stdout, stderr } = await execAsync(`rclone config delete "${remoteName}"`);
      
      if (stderr && !stderr.includes('Deleted remote')) {
        logger.error(`Error deleting drive config: ${stderr}`);
        return false;
      }
      
      logger.info(`Successfully deleted drive configuration: ${remoteName}`);
      logger.debug(`Delete output: ${stdout}`);
      
      // Remove from our internal tracking
      for (const [name, config] of this.mountedDrives.entries()) {
        if (config.driveName === driveName || name === driveName) {
          this.mountedDrives.delete(name);
          break;
        }
      }
      
      this.emit('drive-deleted', { driveName: remoteName });
      return true;
    } catch (error) {
      logger.error(`Failed to delete drive ${driveName}:`, error);
      return false;
    }
  }

  /**
   * Get mounted drives
   */
  public getMountedDrives(): SimpleDriveConfig[] {
    return Array.from(this.mountedDrives.values());
  }

  /**
   * Test if a drive is accessible
   */
  private async testDriveAccess(remoteName: string): Promise<boolean> {
    try {
      const { stdout } = await execAsync(`rclone lsd ${remoteName}: 2>&1`);
      return !stdout.includes('error') && !stdout.includes('failed') && !stdout.includes('not found');
    } catch (error) {
      return false;
    }
  }

  /**
   * Update rclone config
   */
  private async updateRcloneConfig(remoteName: string, config: string): Promise<void> {
    if (fs.existsSync(this.configPath)) {
      const existingConfig = fs.readFileSync(this.configPath, 'utf-8');
      
      // Remove existing config for this remote
      const configLines = existingConfig.split('\n');
      const startIdx = configLines.findIndex(line => line === `[${remoteName}]`);
      
      if (startIdx !== -1) {
        let endIdx = configLines.findIndex((line, idx) => idx > startIdx && line.startsWith('['));
        if (endIdx === -1) endIdx = configLines.length;
        configLines.splice(startIdx, endIdx - startIdx);
        fs.writeFileSync(this.configPath, configLines.join('\n'));
      }
      
      // Append new config
      fs.appendFileSync(this.configPath, '\n' + config);
    } else {
      fs.writeFileSync(this.configPath, config);
    }
  }

  /**
   * Generate unique session ID
   */
  private generateSessionId(): string {
    return Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
  }

  /**
   * Clean up expired authentication sessions
   */
  private cleanupExpiredSessions(): void {
    const now = new Date();
    for (const [id, session] of this.authSessions.entries()) {
      if (session.expiresAt < now) {
        this.authSessions.delete(id);
      }
    }
  }

  /**
   * Quick setup with one-click authentication URL
   */
  public async getQuickSetupUrl(driveName: string): Promise<string> {
    const session = await this.startAuthentication(driveName);
    
    // Return a URL that opens Google OAuth in a popup
    // The user just needs to sign in and authorize
    return session.authUrl;
  }
}

export default SimpleGoogleDriveMount;
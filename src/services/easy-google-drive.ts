import { exec } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs/promises';
import { logger } from '../utils/logger';

const execAsync = promisify(exec);

export interface GoogleDriveAuthResult {
  success: boolean;
  message: string;
  authUrl?: string;
  configCommand?: string;
  mountPath?: string;
}

interface GoogleDriveTokenPayload {
  access_token: string;
  refresh_token: string;
  [key: string]: unknown;
}

export class EasyGoogleDriveService {
  private mountPrefix = 'file-explorer-';

  /**
   * Step 1: Generate the authorization URL for Google Drive
   */
  async getAuthorizationUrl(driveName: string): Promise<GoogleDriveAuthResult> {
    try {
      const safeName = driveName.toLowerCase().replace(/[^a-z0-9-]/g, '-');
      const remoteName = `${this.mountPrefix}gdrive-${safeName}`;
      
      logger.info(`Generating auth URL for ${remoteName}`);
      
      // Create a basic rclone config for Google Drive
      const configPath = '/root/.config/rclone/rclone.conf';
      await execAsync('mkdir -p /root/.config/rclone');
      
      // Read existing config
      let configContent = '';
      try {
        configContent = await fs.readFile(configPath, 'utf-8');
      } catch {
        // Config doesn't exist
      }
      
      // Remove any existing config with same name
      const configLines = configContent.split('\n');
      const newConfigLines: string[] = [];
      let skipSection = false;
      
      for (const line of configLines) {
        if (line.trim().startsWith('[') && line.trim().endsWith(']')) {
          skipSection = line.trim() === `[${remoteName}]`;
        }
        if (!skipSection && line.trim()) {
          newConfigLines.push(line);
        }
      }
      
      // Add new config
      const newConfig = [
        ...newConfigLines,
        `[${remoteName}]`,
        'type = drive',
        'scope = drive',
        ''
      ].join('\n');
      
      await fs.writeFile(configPath, newConfig);
      
      // Return instructions for manual authorization
      return {
        success: true,
        message: 'Authorization required',
        authUrl: 'https://accounts.google.com/o/oauth2/auth',
        configCommand: `rclone authorize "drive"`,
        mountPath: undefined
      };
    } catch (error) {
      logger.error(`Failed to generate auth URL: ${error}`);
      return {
        success: false,
        message: `Failed to generate authorization: ${error}`
      };
    }
  }

  /**
   * Step 2: Complete authorization with the token and mount the drive
   */
  async authorizeAndMount(
    driveName: string,
    authToken: string,
    clientId?: string,
    clientSecret?: string
  ): Promise<GoogleDriveAuthResult> {
    try {
      const safeName = driveName.toLowerCase().replace(/[^a-z0-9-]/g, '-');
      const remoteName = `${this.mountPrefix}gdrive-${safeName}`;
      const mountPath = `/mnt/${this.mountPrefix}gdrive-${safeName}`;
      
      logger.info(`Authorizing and mounting ${remoteName}`);
      
      // Parse the token (it should be a JSON object)
      let tokenData: GoogleDriveTokenPayload;
      try {
        const cleanToken = authToken.trim().replace(/^["']|["']$/g, '');
        const parsed = JSON.parse(cleanToken) as Partial<GoogleDriveTokenPayload>;

        if (!parsed.access_token || !parsed.refresh_token) {
          throw new Error('Token JSON must include access_token and refresh_token');
        }
        tokenData = {
          access_token: parsed.access_token,
          refresh_token: parsed.refresh_token,
          ...parsed,
        };
      } catch (e) {
        logger.error('Failed to parse Google Drive token payload', e);
        throw new Error('Invalid Google Drive token JSON. Please paste the full JSON blob returned by rclone authorize.');
      }
      
      // Update the rclone config with the token
      const configPath = '/root/.config/rclone/rclone.conf';
      const configContent = await fs.readFile(configPath, 'utf-8');
      
      // Find and update the remote section
      const configLines = configContent.split('\n');
      const filteredLines: string[] = [];
      let skipSection = false;

      for (const line of configLines) {
        if (line.trim().startsWith('[') && line.trim().endsWith(']')) {
          skipSection = line.trim() === `[${remoteName}]`;
        }

        if (!skipSection && line !== '') {
          filteredLines.push(line);
        }
      }

      const newSection: string[] = [
        `[${remoteName}]`,
        'type = drive',
        'scope = drive'
      ];

      if (clientId) {
        newSection.push(`client_id = ${clientId}`);
      }

      if (clientSecret) {
        newSection.push(`client_secret = ${clientSecret}`);
      }

      newSection.push(`token = ${JSON.stringify(tokenData)}`);
      newSection.push('');

      const finalConfig = [...filteredLines, ...newSection].join('\n');
      await fs.writeFile(configPath, finalConfig + (finalConfig.endsWith('\n') ? '' : '\n'));
      
      // Test the configuration
      const { stdout: testOutput } = await execAsync(
        `rclone lsd ${remoteName}: --fast-list 2>&1 | head -1 || true`
      );
      
      if (testOutput.trim() && /Error|Failed|invalid/i.test(testOutput)) {
        throw new Error(`Authorization failed: ${testOutput.trim()}`);
      }
      
      // Create mount directory
      await execAsync(`mkdir -p ${mountPath}`);
      
      // Mount with optimized settings
      const mountCmd = `rclone mount ${remoteName}: ${mountPath} \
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
      
      await execAsync(mountCmd);
      
      // Verify mount succeeded
      await new Promise(resolve => setTimeout(resolve, 2000));
      const { stdout: checkMount } = await execAsync(`mount | grep "${mountPath}" || true`);
      
      if (!checkMount) {
        throw new Error('Mount failed - mount point not found');
      }
      
      logger.info(`Successfully mounted Google Drive at ${mountPath}`);
      
      return {
        success: true,
        message: `Google Drive "${driveName}" mounted successfully!`,
        mountPath
      };
    } catch (error) {
      logger.error(`Failed to authorize and mount: ${error}`);
      return {
        success: false,
        message: `Failed to mount Google Drive: ${error}`
      };
    }
  }

  /**
   * Simple one-step mount for users who already have a token
   */
  async quickMount(driveName: string, token: string, clientId?: string, clientSecret?: string): Promise<GoogleDriveAuthResult> {
    return this.authorizeAndMount(driveName, token, clientId, clientSecret);
  }

  /**
   * Get instructions for manual authorization
   */
  getManualInstructions(): string {
    return `
To authorize Google Drive:

1. Open a terminal and run:
   rclone authorize "drive"

2. A browser will open (or you'll get a URL to visit)

3. Sign in with your Google account and authorize rclone

4. You'll be redirected to a success page

5. Go back to the terminal - you'll see a message like:
   "Paste the following into your remote machine"
   
6. Copy the JSON token that appears (everything between the curly braces { })

7. Paste that token here in the wizard

The token will look something like:
{"access_token":"ya29.xxx...","token_type":"Bearer","refresh_token":"1//xxx...","expiry":"2024-01-01T12:00:00.000000+00:00"}
    `.trim();
  }
}

export default new EasyGoogleDriveService();

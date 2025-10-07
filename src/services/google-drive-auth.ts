import { exec, spawn } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';
import { logger } from '../utils/logger';

const execAsync = promisify(exec);

export interface GoogleDriveConfig {
  email: string;
  password: string;
  twoFactorCode?: string;
  remoteName?: string;
  mountPath?: string;
  driveFolder?: string;
}

export class GoogleDriveAuth {
  private configPath: string = path.join(process.env.HOME || '/root', '.config/rclone/rclone.conf');
  private tokenCachePath: string = '/root/embyconnect/data/gdrive-tokens.json';

  constructor() {
    this.ensureConfigDirectory();
  }

  private ensureConfigDirectory(): void {
    const configDir = path.dirname(this.configPath);
    if (!fs.existsSync(configDir)) {
      fs.mkdirSync(configDir, { recursive: true });
    }
    
    const dataDir = path.dirname(this.tokenCachePath);
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
  }

  /**
   * Setup Google Drive using service account (no interactive auth needed)
   * This is the recommended approach for server environments
   */
  public async setupWithServiceAccount(serviceAccountPath: string, remoteName: string = 'gdrive-crime'): Promise<boolean> {
    try {
      logger.info('Setting up Google Drive with service account');
      
      // Check if service account file exists
      if (!fs.existsSync(serviceAccountPath)) {
        throw new Error(`Service account file not found: ${serviceAccountPath}`);
      }

      // Create rclone config for service account
      const config = `[${remoteName}]
type = drive
scope = drive
service_account_file = ${serviceAccountPath}
team_drive = 
`;

      // Write or append to rclone config
      if (fs.existsSync(this.configPath)) {
        const existingConfig = fs.readFileSync(this.configPath, 'utf-8');
        if (!existingConfig.includes(`[${remoteName}]`)) {
          fs.appendFileSync(this.configPath, '\n' + config);
        } else {
          logger.info(`Remote ${remoteName} already exists in config`);
        }
      } else {
        fs.writeFileSync(this.configPath, config);
      }

      // Test the configuration
      await execAsync(`rclone lsd ${remoteName}:`);
      logger.info('Google Drive configured successfully with service account');
      return true;
    } catch (error) {
      logger.error('Failed to setup Google Drive with service account:', error);
      return false;
    }
  }

  /**
   * Setup Google Drive using OAuth2 with automated token retrieval
   * This uses rclone's headless authentication
   */
  public async setupWithOAuth(config: GoogleDriveConfig): Promise<{ success: boolean; authUrl?: string; message?: string }> {
    try {
      const remoteName = config.remoteName || 'gdrive-crime';
      logger.info(`Setting up Google Drive OAuth for ${config.email}`);

      // Step 1: Create basic rclone config
      const rcloneConfig = `[${remoteName}]
type = drive
client_id = 
client_secret = 
scope = drive
root_folder_id = 
token = 
team_drive = 
`;

      // Write initial config
      if (fs.existsSync(this.configPath)) {
        const existingConfig = fs.readFileSync(this.configPath, 'utf-8');
        if (existingConfig.includes(`[${remoteName}]`)) {
          // Remove existing config
          const configLines = existingConfig.split('\n');
          const startIdx = configLines.findIndex(line => line === `[${remoteName}]`);
          if (startIdx !== -1) {
            let endIdx = configLines.findIndex((line, idx) => idx > startIdx && line.startsWith('['));
            if (endIdx === -1) endIdx = configLines.length;
            configLines.splice(startIdx, endIdx - startIdx);
            fs.writeFileSync(this.configPath, configLines.join('\n'));
          }
        }
        fs.appendFileSync(this.configPath, '\n' + rcloneConfig);
      } else {
        fs.writeFileSync(this.configPath, rcloneConfig);
      }

      // Step 2: Get OAuth URL using rclone authorize
      const authProcess = spawn('rclone', ['authorize', 'drive'], {
        stdio: ['pipe', 'pipe', 'pipe']
      });

      let authUrl = '';

      return new Promise((resolve, reject) => {
        authProcess.stdout.on('data', (data) => {
          const output = data.toString();
          
          // Extract auth URL
          const urlMatch = output.match(/https:\/\/accounts\.google\.com[^\s]+/);
          if (urlMatch && !authUrl) {
            authUrl = urlMatch[0];
            logger.info(`Got auth URL: ${authUrl}`);
            
            // Return the URL for user to authenticate
            resolve({
              success: false,
              authUrl,
              message: 'Please visit the URL to authenticate. Then call completeAuth with the code.'
            });
          }
        });

        authProcess.stderr.on('data', (data) => {
          logger.error('rclone authorize stderr:', data.toString());
        });

        authProcess.on('error', (error) => {
          logger.error('Failed to start rclone authorize:', error);
          reject(error);
        });

        authProcess.on('close', (code) => {
          if (code !== 0 && !authUrl) {
            reject(new Error(`rclone authorize exited with code ${code}`));
          }
        });
      });
    } catch (error) {
      logger.error('Failed to setup Google Drive OAuth:', error);
      return { success: false, message: (error as Error).message };
    }
  }

  /**
   * Complete OAuth authentication with the code from Google
   */
  public async completeOAuthWithCode(remoteName: string, authCode: string): Promise<boolean> {
    try {
      logger.info('Completing OAuth with authorization code');

      // Use rclone config update to set the token
      await execAsync(`rclone config update ${remoteName} token "${authCode}"`);
      
      // Test the configuration
      const testResult = await this.testDriveAccess(remoteName);
      if (testResult) {
        logger.info('Google Drive OAuth completed successfully');
        return true;
      }
      
      return false;
    } catch (error) {
      logger.error('Failed to complete OAuth:', error);
      return false;
    }
  }

  /**
   * Alternative: Use rclone's web GUI for authentication
   * This starts a local web server for authentication
   */
  public async setupWithWebGUI(port: number = 5572): Promise<{ success: boolean; url?: string; message?: string }> {
    try {
      logger.info('Starting rclone web GUI for authentication');

      // Start rclone web GUI
      const rcdProcess = spawn('rclone', ['rcd', '--rc-web-gui', '--rc-addr', `:${port}`, '--rc-no-auth'], {
        detached: true,
        stdio: 'ignore'
      });

      rcdProcess.unref();

      // Wait for server to start
      await new Promise(resolve => setTimeout(resolve, 2000));

      const guiUrl = `http://localhost:${port}`;
      
      return {
        success: true,
        url: guiUrl,
        message: `Web GUI started at ${guiUrl}. Use it to configure Google Drive.`
      };
    } catch (error) {
      logger.error('Failed to start rclone web GUI:', error);
      return { success: false, message: (error as Error).message };
    }
  }

  /**
   * Mount Google Drive to filesystem
   */
  public async mountDrive(
    remoteName: string = 'gdrive-crime',
    mountPath: string = '/mnt/gdrive-crime',
    driveFolder: string = 'EmbyLibraryLive/Crime'
  ): Promise<boolean> {
    try {
      // Check if already mounted
      const { stdout: mountCheck } = await execAsync(`mount | grep "${mountPath}"`).catch(() => ({ stdout: '' }));
      if (mountCheck) {
        logger.info(`Drive already mounted at ${mountPath}`);
        return true;
      }

      // Create mount point if it doesn't exist
      if (!fs.existsSync(mountPath)) {
        await execAsync(`sudo mkdir -p ${mountPath}`);
      }

      // Mount with rclone
      const mountCmd = `rclone mount ${remoteName}:${driveFolder} ${mountPath} \
        --allow-other \
        --allow-non-empty \
        --daemon \
        --vfs-cache-mode writes \
        --vfs-cache-max-size 10G \
        --log-file=/var/log/rclone-gdrive.log`;

      await execAsync(mountCmd);
      
      // Wait for mount to complete
      await new Promise(resolve => setTimeout(resolve, 2000));
      
      // Verify mount
      const { stdout: verifyMount } = await execAsync(`mount | grep "${mountPath}"`).catch(() => ({ stdout: '' }));
      if (verifyMount) {
        logger.info(`Successfully mounted Google Drive at ${mountPath}`);
        return true;
      }

      return false;
    } catch (error) {
      logger.error('Failed to mount Google Drive:', error);
      return false;
    }
  }

  /**
   * Unmount Google Drive
   */
  public async unmountDrive(mountPath: string = '/mnt/gdrive-crime'): Promise<boolean> {
    try {
      await execAsync(`fusermount -u ${mountPath}`);
      logger.info(`Unmounted drive at ${mountPath}`);
      return true;
    } catch (error) {
      logger.error('Failed to unmount drive:', error);
      return false;
    }
  }

  /**
   * Test if Google Drive is accessible
   */
  public async testDriveAccess(remoteName: string = 'gdrive-crime'): Promise<boolean> {
    try {
      const { stdout } = await execAsync(`rclone lsd ${remoteName}: 2>&1`);
      return !stdout.includes('error') && !stdout.includes('failed');
    } catch (error) {
      return false;
    }
  }

  /**
   * Create service account instructions
   */
  public getServiceAccountInstructions(): string {
    return `
# Google Drive Service Account Setup (Recommended for Servers)

## Step 1: Create Service Account
1. Go to https://console.cloud.google.com/
2. Create a new project or select existing
3. Enable Google Drive API:
   - Go to "APIs & Services" > "Library"
   - Search for "Google Drive API"
   - Click Enable

## Step 2: Create Service Account
1. Go to "APIs & Services" > "Credentials"
2. Click "Create Credentials" > "Service Account"
3. Fill in service account details
4. Click "Create and Continue"
5. Grant role: "Editor" or "Owner"
6. Click "Done"

## Step 3: Create Key
1. Click on the service account you created
2. Go to "Keys" tab
3. Click "Add Key" > "Create new key"
4. Choose JSON format
5. Save the file as 'gdrive-service-account.json'

## Step 4: Share Google Drive folder
1. Get the service account email from the JSON file
2. Share your Google Drive folder with this email
3. Give it "Editor" permissions

## Step 5: Upload to server
Upload the JSON file to: /root/embyconnect/data/gdrive-service-account.json

Then the system can automatically configure the mount.
`;
  }

  /**
   * Setup using existing rclone config token
   * This is useful if you've already authenticated on another machine
   */
  public async setupWithExistingToken(
    remoteName: string,
    token: string,
    clientId?: string,
    clientSecret?: string
  ): Promise<boolean> {
    try {
      logger.info('Setting up Google Drive with existing token');

      const config = `[${remoteName}]
type = drive
client_id = ${clientId || ''}
client_secret = ${clientSecret || ''}
scope = drive
token = ${token}
team_drive = 
`;

      // Write config
      if (fs.existsSync(this.configPath)) {
        const existingConfig = fs.readFileSync(this.configPath, 'utf-8');
        if (!existingConfig.includes(`[${remoteName}]`)) {
          fs.appendFileSync(this.configPath, '\n' + config);
        }
      } else {
        fs.writeFileSync(this.configPath, config);
      }

      // Test configuration
      const success = await this.testDriveAccess(remoteName);
      if (success) {
        logger.info('Google Drive configured successfully with existing token');
      }
      return success;
    } catch (error) {
      logger.error('Failed to setup with existing token:', error);
      return false;
    }
  }

  /**
   * Get current rclone config for a remote
   */
  public async getRemoteConfig(remoteName: string): Promise<Record<string, unknown> | null> {
    try {
      const { stdout } = await execAsync(`rclone config dump | jq '.["${remoteName}"]'`);
      return JSON.parse(stdout) as Record<string, unknown>;
    } catch (error) {
      logger.error('Failed to get remote config:', error);
      return null;
    }
  }
}

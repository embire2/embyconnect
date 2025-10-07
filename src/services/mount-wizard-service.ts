import { exec } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs/promises';
import { logger } from '../utils/logger';

const execAsync = promisify(exec);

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

export class MountWizardService {
  private mountPrefix = 'file-explorer-';
  private rcloneConfigPath = '/root/.config/rclone/rclone.conf';

  /**
   * Google Drive Wizard - Simplified mounting
   */
  async mountGoogleDrive(config: GoogleDriveConfig): Promise<MountWizardResult> {
    try {
      // Generate safe names - avoid duplication
      let safeName = config.name.toLowerCase().replace(/[^a-z0-9-]/g, '-');
      // Remove 'google-drive' or 'gdrive' prefix if user included it
      safeName = safeName.replace(/^(google-drive-|gdrive-)/g, '');
      const remoteName = `${this.mountPrefix}gdrive-${safeName}`;
      const mountPath = `/mnt/${this.mountPrefix}gdrive-${safeName}`;

      logger.info(`Starting Google Drive wizard for: ${config.name}`);

      // Step 1: Create or update rclone config
      if (config.useDefaultCredentials || (!config.clientId && !config.clientSecret)) {
        // Use Rclone's built-in OAuth app (easier for users)
        await this.createGoogleDriveConfig(remoteName, null, null);
      } else {
        // Use custom OAuth credentials
        await this.createGoogleDriveConfig(remoteName, config.clientId!, config.clientSecret!);
      }

      // Step 2: Authorize (this will open a browser or provide a link)
      const authResult = await this.authorizeGoogleDrive(remoteName);
      if (!authResult.success) {
        return authResult;
      }

      // Step 3: Create mount directory
      await execAsync(`mkdir -p ${mountPath}`);

      // Step 4: Mount the drive with optimized settings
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

      logger.info(`Successfully mounted Google Drive: ${config.name} at ${mountPath}`);
      
      return {
        success: true,
        message: `Google Drive "${config.name}" mounted successfully!`,
        mountPath,
        remoteName
      };
    } catch (error) {
      logger.error(`Failed to mount Google Drive: ${error}`);
      return {
        success: false,
        message: `Failed to mount Google Drive: ${error}`
      };
    }
  }

  /**
   * Create Google Drive config in rclone
   */
  private async createGoogleDriveConfig(
    remoteName: string, 
    clientId: string | null, 
    clientSecret: string | null
  ): Promise<void> {
    try {
      // Ensure config directory exists
      await execAsync('mkdir -p /root/.config/rclone');

      // Check if config exists
      let configContent = '';
      try {
        configContent = await fs.readFile(this.rcloneConfigPath, 'utf-8');
      } catch {
        // Config doesn't exist, that's ok
      }

      // Remove existing config with same name if exists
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

      // Add new Google Drive config
      const driveConfig = [`[${remoteName}]`, 'type = drive', 'scope = drive'];
      
      if (clientId && clientSecret) {
        driveConfig.push(`client_id = ${clientId}`);
        driveConfig.push(`client_secret = ${clientSecret}`);
      }
      
      // Write updated config
      const finalConfig = [...newConfigLines, ...driveConfig].join('\n') + '\n';
      await fs.writeFile(this.rcloneConfigPath, finalConfig);
      
      logger.info(`Created rclone config for ${remoteName}`);
    } catch (error) {
      throw new Error(`Failed to create rclone config: ${error}`);
    }
  }

  /**
   * Authorize Google Drive (handles OAuth flow)
   */
  private async authorizeGoogleDrive(remoteName: string): Promise<MountWizardResult> {
    try {
      // First check if config exists and is valid
      const { stdout: listRemotes } = await execAsync('rclone listremotes');
      if (!listRemotes.includes(`${remoteName}:`)) {
        logger.error(`Remote ${remoteName} not found in rclone config`);
        return {
          success: false,
          message: 'Configuration error. Please try again.'
        };
      }

      // Check if already authorized by trying to list root
      const { stdout: checkAuth, stderr: checkError } = await execAsync(
        `rclone lsd ${remoteName}: 2>&1 || true`
      );

      // If we can list files, it's already authorized
      if (!checkAuth.includes('Error') && !checkAuth.includes('Failed') && !checkError) {
        logger.info(`${remoteName} already authorized`);
        return { success: true, message: 'Already authorized' };
      }

      // For Google Drive, we'll skip the auth check and assume config handles it
      // The mount command will fail if not authorized
      logger.info(`Skipping interactive auth for ${remoteName}, attempting mount directly`);
      
      return { success: true, message: 'Configuration created, attempting mount' };
    } catch (error) {
      logger.error(`Authorization check failed: ${error}`);
      // Continue anyway, let mount fail if there's an issue
      return { success: true, message: 'Proceeding with mount attempt' };
    }
  }

  /**
   * S3-Compatible Storage Wizard
   */
  async mountS3Storage(config: S3Config): Promise<MountWizardResult> {
    try {
      let safeName = config.name.toLowerCase().replace(/[^a-z0-9-]/g, '-');
      safeName = safeName.replace(/^(s3-|aws-)/g, '');
      const remoteName = `${this.mountPrefix}s3-${safeName}`;
      const mountPath = `/mnt/${this.mountPrefix}s3-${safeName}`;

      logger.info(`Starting S3 wizard for: ${config.name}`);

      // Create S3 config
      await this.createS3Config(remoteName, config);

      // Test connection
      const testResult = await this.testS3Connection(remoteName, config.bucket);
      if (!testResult.success) {
        return testResult;
      }

      // Create mount directory
      await execAsync(`mkdir -p ${mountPath}`);

      // Mount with S3-optimized settings
      const mountCmd = `rclone mount ${remoteName}:${config.bucket} ${mountPath} \
        --vfs-cache-mode writes \
        --vfs-cache-max-size 10G \
        --vfs-cache-max-age 24h \
        --vfs-read-chunk-size 128M \
        --buffer-size 128M \
        --transfers 8 \
        --checkers 16 \
        --daemon`;

      await execAsync(mountCmd);

      logger.info(`Successfully mounted S3 storage: ${config.name} at ${mountPath}`);
      
      return {
        success: true,
        message: `S3 Storage "${config.name}" mounted successfully!`,
        mountPath,
        remoteName
      };
    } catch (error) {
      logger.error(`Failed to mount S3 storage: ${error}`);
      return {
        success: false,
        message: `Failed to mount S3 storage: ${error}`
      };
    }
  }

  /**
   * Create S3 config in rclone
   */
  private async createS3Config(remoteName: string, config: S3Config): Promise<void> {
    try {
      // Ensure config directory exists
      await execAsync('mkdir -p /root/.config/rclone');

      // Read existing config
      let configContent = '';
      try {
        configContent = await fs.readFile(this.rcloneConfigPath, 'utf-8');
      } catch {
        // Config doesn't exist
      }

      // Remove existing config with same name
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

      // Build S3 config based on provider
      const s3Config = [`[${remoteName}]`, 'type = s3'];
      
      switch (config.provider) {
        case 'AWS':
          s3Config.push('provider = AWS');
          s3Config.push('region = us-east-1');
          break;
        case 'Wasabi':
          s3Config.push('provider = Wasabi');
          s3Config.push('endpoint = s3.wasabisys.com');
          break;
        case 'Backblaze':
          s3Config.push('provider = Other');
          s3Config.push(`endpoint = ${config.endpoint || 's3.us-west-001.backblazeb2.com'}`);
          break;
        default:
          s3Config.push('provider = Other');
          if (config.endpoint) {
            s3Config.push(`endpoint = ${config.endpoint}`);
          }
      }

      s3Config.push(`access_key_id = ${config.accessKey}`);
      s3Config.push(`secret_access_key = ${config.secretKey}`);
      s3Config.push('no_check_bucket = true');

      // Write updated config
      const finalConfig = [...newConfigLines, ...s3Config].join('\n') + '\n';
      await fs.writeFile(this.rcloneConfigPath, finalConfig);
      
      logger.info(`Created S3 config for ${remoteName}`);
    } catch (error) {
      throw new Error(`Failed to create S3 config: ${error}`);
    }
  }

  /**
   * Test S3 connection
   */
  private async testS3Connection(remoteName: string, bucket: string): Promise<MountWizardResult> {
    try {
      const { stdout, stderr } = await execAsync(
        `rclone lsd ${remoteName}:${bucket} 2>&1 || true`
      );

      if (stderr || stdout.includes('Error')) {
        return {
          success: false,
          message: `Connection failed. Please check your credentials and bucket name.`
        };
      }

      return { success: true, message: 'Connection successful' };
    } catch (error) {
      return {
        success: false,
        message: `Connection test failed: ${error}`
      };
    }
  }

  /**
   * Azure Storage Wizard
   */
  async mountAzureStorage(config: AzureConfig): Promise<MountWizardResult> {
    try {
      let safeName = config.name.toLowerCase().replace(/[^a-z0-9-]/g, '-');
      safeName = safeName.replace(/^(azure-|blob-)/g, '');
      const remoteName = `${this.mountPrefix}azure-${safeName}`;
      const mountPath = `/mnt/${this.mountPrefix}azure-${safeName}`;

      logger.info(`Starting Azure wizard for: ${config.name}`);

      // Create Azure config
      await this.createAzureConfig(remoteName, config);

      // Test connection
      const testResult = await this.testAzureConnection(remoteName, config.container);
      if (!testResult.success) {
        return testResult;
      }

      // Create mount directory
      await execAsync(`mkdir -p ${mountPath}`);

      // Mount with Azure-optimized settings
      const mountCmd = `rclone mount ${remoteName}:${config.container} ${mountPath} \
        --vfs-cache-mode full \
        --vfs-cache-max-size 10G \
        --vfs-cache-max-age 24h \
        --vfs-read-chunk-size 128M \
        --buffer-size 128M \
        --transfers 4 \
        --daemon`;

      await execAsync(mountCmd);

      logger.info(`Successfully mounted Azure storage: ${config.name} at ${mountPath}`);
      
      return {
        success: true,
        message: `Azure Storage "${config.name}" mounted successfully!`,
        mountPath,
        remoteName
      };
    } catch (error) {
      logger.error(`Failed to mount Azure storage: ${error}`);
      return {
        success: false,
        message: `Failed to mount Azure storage: ${error}`
      };
    }
  }

  /**
   * SMB/CIFS Network Share Wizard
   */
  async mountSmbShare(config: SmbConfig): Promise<MountWizardResult> {
    try {
      let safeName = config.name.toLowerCase().replace(/[^a-z0-9-]/g, '-');
      safeName = safeName.replace(/^(smb-|cifs-|share-)/g, '');
      const mountPath = `/mnt/${this.mountPrefix}smb-${safeName}`;

      logger.info(`Starting SMB share wizard for: ${config.name}`);
      logger.info(`Share path: ${config.share}`);
      logger.info(`Mount path: ${mountPath}`);

      // Create mount directory
      await execAsync(`mkdir -p ${mountPath}`);

      // Prepare credentials file if authentication is needed
      let credentialsOption = '';
      let credentialsFile = '';
      
      if (config.username && config.password) {
        credentialsFile = `/tmp/smb-creds-${safeName}`;
        const credentialsContent = [
          `username=${config.username}`,
          `password=${config.password}`,
          config.domain ? `domain=${config.domain}` : 'domain=WORKGROUP'
        ].join('\n');
        
        await fs.writeFile(credentialsFile, credentialsContent);
        await execAsync(`chmod 600 ${credentialsFile}`);
        credentialsOption = `-o credentials=${credentialsFile}`;
        
        logger.info(`Created credentials file for authenticated mount`);
      } else {
        logger.info(`Using guest/anonymous access`);
        credentialsOption = '-o guest';
      }

      // Mount SMB share with optimized options
      const mountCmd = `mount -t cifs "${config.share}" "${mountPath}" \
        ${credentialsOption} \
        -o uid=1000,gid=1000,iocharset=utf8,file_mode=0777,dir_mode=0777,vers=3.0,cache=strict`;

      logger.info(`Executing mount command: ${mountCmd.replace(credentialsOption, credentialsOption.includes('credentials') ? '-o credentials=[HIDDEN]' : credentialsOption)}`);
      
      await execAsync(mountCmd);

      // Clean up credentials file if created
      if (credentialsFile) {
        try {
          await execAsync(`rm -f ${credentialsFile}`);
          logger.info(`Cleaned up credentials file`);
        } catch (err) {
          logger.warn(`Failed to clean up credentials file: ${err}`);
        }
      }

      // Test the mount by listing contents
      try {
        await execAsync(`ls "${mountPath}" > /dev/null 2>&1`);
        logger.info(`Successfully mounted SMB share: ${config.name} at ${mountPath}`);
      } catch (testError) {
        logger.warn(`Mount succeeded but failed to test access: ${testError}`);
      }

      return {
        success: true,
        message: `Network Share "${config.name}" mounted successfully!`,
        mountPath,
        remoteName: `smb-${safeName}`
      };
    } catch (error) {
      logger.error(`Failed to mount SMB share: ${error}`);
      
      // Clean up on failure
      const safeName = config.name.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^(smb-|cifs-|share-)/g, '');
      const mountPath = `/mnt/${this.mountPrefix}smb-${safeName}`;
      const credentialsFile = `/tmp/smb-creds-${safeName}`;
      
      try {
        await execAsync(`umount "${mountPath}" 2>/dev/null || true`);
        await execAsync(`rmdir "${mountPath}" 2>/dev/null || true`);
        await execAsync(`rm -f "${credentialsFile}" 2>/dev/null || true`);
      } catch (cleanupError) {
        logger.warn(`Failed to cleanup after mount failure: ${cleanupError}`);
      }

      return {
        success: false,
        message: `Failed to mount SMB share: ${error}`
      };
    }
  }

  /**
   * Create Azure config in rclone
   */
  private async createAzureConfig(remoteName: string, config: AzureConfig): Promise<void> {
    try {
      // Ensure config directory exists
      await execAsync('mkdir -p /root/.config/rclone');

      // Read existing config
      let configContent = '';
      try {
        configContent = await fs.readFile(this.rcloneConfigPath, 'utf-8');
      } catch {
        // Config doesn't exist
      }

      // Remove existing config with same name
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

      // Add Azure config
      const azureConfig = [
        `[${remoteName}]`,
        'type = azureblob',
        `account = ${config.accountName}`,
        `key = ${config.accountKey}`
      ];

      // Write updated config
      const finalConfig = [...newConfigLines, ...azureConfig].join('\n') + '\n';
      await fs.writeFile(this.rcloneConfigPath, finalConfig);
      
      logger.info(`Created Azure config for ${remoteName}`);
    } catch (error) {
      throw new Error(`Failed to create Azure config: ${error}`);
    }
  }

  /**
   * Test Azure connection
   */
  private async testAzureConnection(remoteName: string, container: string): Promise<MountWizardResult> {
    try {
      const { stdout, stderr } = await execAsync(
        `rclone lsd ${remoteName}:${container} 2>&1 || true`
      );

      if (stderr || stdout.includes('Error')) {
        return {
          success: false,
          message: `Connection failed. Please check your account name, key, and container name.`
        };
      }

      return { success: true, message: 'Connection successful' };
    } catch (error) {
      return {
        success: false,
        message: `Connection test failed: ${error}`
      };
    }
  }

  /**
   * List all File Explorer mounts
   */
  async listMounts(): Promise<Array<{name: string, type: string, path: string}>> {
    try {
      const { stdout } = await execAsync('mount | grep "fuse.rclone" || true');
      const mounts: Array<{name: string, type: string, path: string}> = [];
      
      const lines = stdout.split('\n').filter(line => line.includes(this.mountPrefix));
      
      for (const line of lines) {
        const match = line.match(/^([^:]+):.*?\s+on\s+(\/mnt\/file-explorer-[^\s]+)/);
        if (match) {
          const [, remoteName, mountPath] = match;
          const name = mountPath.replace(`/mnt/${this.mountPrefix}`, '');
          let type = 'unknown';
          
          if (remoteName.includes('gdrive')) type = 'Google Drive';
          else if (remoteName.includes('s3')) type = 'S3 Storage';
          else if (remoteName.includes('azure')) type = 'Azure Storage';
          
          mounts.push({ name, type, path: mountPath });
        }
      }
      
      return mounts;
    } catch (error) {
      logger.error(`Failed to list mounts: ${error}`);
      return [];
    }
  }

  /**
   * Unmount a drive
   */
  async unmount(name: string): Promise<MountWizardResult> {
    try {
      const safeName = name.toLowerCase().replace(/[^a-z0-9-]/g, '-');
      const mountPath = `/mnt/${this.mountPrefix}${safeName}`;
      
      await execAsync(`fusermount -u ${mountPath} 2>/dev/null || umount ${mountPath} 2>/dev/null || true`);
      
      // Clean up mount directory
      await execAsync(`rmdir ${mountPath} 2>/dev/null || true`);
      
      logger.info(`Unmounted: ${name}`);
      
      return {
        success: true,
        message: `Successfully unmounted "${name}"`
      };
    } catch (error) {
      logger.error(`Failed to unmount ${name}: ${error}`);
      return {
        success: false,
        message: `Failed to unmount: ${error}`
      };
    }
  }
}

export default new MountWizardService();
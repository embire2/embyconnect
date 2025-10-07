import { exec } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';
import { logger } from '../utils/logger';

const execAsync = promisify(exec);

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

export class AzureStorageMount {
  private configPath: string = path.join(process.env.HOME || '/root', '.config/rclone/rclone.conf');
  
  constructor() {
    this.ensureConfigDirectory();
  }
  
  private ensureConfigDirectory(): void {
    const configDir = path.dirname(this.configPath);
    if (!fs.existsSync(configDir)) {
      fs.mkdirSync(configDir, { recursive: true });
    }
  }
  
  /**
   * Configure Azure Blob Storage in rclone
   */
  public async configureAzureStorage(config: AzureStorageConfig): Promise<boolean> {
    try {
      const remoteName = `azure-${config.storageName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
      
      logger.info(`Configuring Azure storage: ${remoteName}`);
      
      let configContent = `[${remoteName}]\ntype = azureblob\naccount = ${config.accountName}\n`;
      
      if (config.accountKey) {
        // Using account key authentication
        configContent += `key = ${config.accountKey}\n`;
      } else if (config.sasUrl) {
        // Using SAS URL authentication
        configContent += `sas_url = ${config.sasUrl}\n`;
      } else {
        throw new Error('Either account key or SAS URL is required');
      }

      if (config.endpointUrl) {
        configContent += `endpoint = ${config.endpointUrl}\n`;
      }
      
      configContent += '\n';
      
      // Update rclone config
      await this.updateRcloneConfig(remoteName, configContent);
      
      await this.testAzureAccess(remoteName, config.containerName);
      
      logger.info(`Successfully configured Azure storage: ${remoteName}`);
      return true;
    } catch (error) {
      logger.error('Failed to configure Azure storage', {
        error: error instanceof Error ? error.message : error,
        stack: error instanceof Error ? error.stack : undefined,
        storageName: config.storageName,
        accountName: config.accountName,
        containerName: config.containerName,
        hasAccountKey: Boolean(config.accountKey),
        hasSasUrl: Boolean(config.sasUrl),
        endpointUrl: config.endpointUrl
      });
      throw error;
    }
  }
  
  /**
   * Mount Azure Blob Storage container
  */
  public async mountAzureStorage(config: AzureStorageConfig): Promise<boolean> {
    const { mountPath, containerName, prefix = '' } = config;
    const remoteName = `azure-${config.storageName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
    try {
      logger.info(`Mounting Azure storage: ${remoteName}:${containerName} at ${mountPath}`);
      
      // Check if already mounted
      const { stdout: mountCheck } = await execAsync(`mount | grep "${mountPath}"`).catch(() => ({ stdout: '' }));
      if (mountCheck) {
        logger.info(`Azure storage already mounted at ${mountPath}`);
        return true;
      }
      
      // Create mount point
      if (!fs.existsSync(mountPath)) {
        await execAsync(`sudo mkdir -p ${mountPath}`);
        await execAsync(`sudo chmod 777 ${mountPath}`);
      }
      
      // Mount with rclone
      const mountSource = prefix 
        ? `${remoteName}:${containerName}/${prefix}`
        : `${remoteName}:${containerName}`;
        
      const mountCmd = [
        'rclone', 'mount', mountSource, mountPath,
        '--daemon',
        '--vfs-cache-mode', 'writes',
        '--vfs-cache-max-size', '20G',
        '--vfs-cache-max-age', '48h',
        '--buffer-size', '64M',
        '--use-mmap',
        '--transfers', '8',
        '--checkers', '16',
        '--azureblob-chunk-size', '64M',
        '--azureblob-upload-concurrency', '16',
        '--log-file', `/var/log/rclone-azure-${config.storageName}.log`,
        '--log-level', 'INFO'
      ];
      
      // Add allow-other only if running as root
      const { stdout: whoami } = await execAsync('whoami');
      if (whoami.trim() === 'root') {
        mountCmd.splice(3, 0, '--allow-other');
      }

      const command = mountCmd.join(' ');
      try {
        await execAsync(command);
      } catch (error: unknown) {
        const { message, stderr, stdout } = this.getExecErrorDetails(error);
        logger.error('Failed to mount Azure storage', {
          command,
          error: message,
          stderr,
          stdout,
          storageName: config.storageName,
          containerName,
          mountPath,
          prefix
        });
        throw new Error(stderr || stdout || message);
      }

      // Wait for mount to stabilize
      await new Promise(resolve => setTimeout(resolve, 3000));

      // Verify mount
      const { stdout: verifyMount } = await execAsync(`mount | grep "${mountPath}"`).catch(() => ({ stdout: '' }));
      if (verifyMount) {
        logger.info(`Successfully mounted Azure storage at ${mountPath}`);
        return true;
      }

      logger.error('Azure mount verification failed', {
        mountPath,
        storageName: config.storageName,
        containerName,
        prefix
      });
      throw new Error('Mount verification failed: mount point not found after rclone mount');
    } catch (error) {
      if (!(error instanceof Error && error.message.startsWith('Failed to mount Azure storage'))) {
        logger.error('Failed to mount Azure storage', {
          error: error instanceof Error ? error.message : error,
          stack: error instanceof Error ? error.stack : undefined,
          storageName: config.storageName,
          containerName,
          mountPath,
          prefix
        });
      }
      throw error;
    }
  }
  
  /**
   * List configured Azure storage remotes
   */
  public async listConfiguredAzureStorages(): Promise<string[]> {
    try {
      const { stdout } = await execAsync('rclone listremotes');
      return stdout.split('\n')
        .filter(line => line.trim())
        .map(line => line.replace(':', ''))
        .filter(name => name.startsWith('azure-'));
    } catch (error) {
      logger.error('Failed to list Azure storages:', error);
      return [];
    }
  }
  
  /**
   * Get mounted Azure storages
   */
  public async getMountedAzureStorages(): Promise<AzureStorageMountInfo[]> {
    try {
      const { stdout } = await execAsync('mount | grep "fuse.rclone.*azure"').catch(() => ({ stdout: '' }));
      const mounts: AzureStorageMountInfo[] = [];
      
      const lines = stdout.split('\n').filter(line => line.trim());
      for (const line of lines) {
        const match = line.match(/^(azure-[^:]+):([^\s]*)\s+on\s+(\S+)/);
        if (match) {
          const [, remoteName, container, mountPath] = match;
          
          // Get account info from config
          const accountName = await this.getAccountNameFromConfig(remoteName);
          
          mounts.push({
            remoteName,
            containerName: container.split('/')[0],
            mountPath,
            status: 'mounted',
            accountName
          });
        }
      }
      
      return mounts;
    } catch (error) {
      logger.error('Failed to get mounted Azure storages:', error);
      return [];
    }
  }
  
  /**
   * Unmount Azure storage
   */
  public async unmountAzureStorage(mountPath: string): Promise<boolean> {
    try {
      // First try fusermount
      await execAsync(`fusermount -u ${mountPath}`).catch(async () => {
        // If that fails, try sudo umount
        await execAsync(`sudo umount ${mountPath}`).catch(async () => {
          // Force unmount if regular unmount fails
          await execAsync(`sudo umount -f ${mountPath}`).catch(async () => {
            // Last resort: lazy unmount
            await execAsync(`sudo umount -l ${mountPath}`);
          });
        });
      });
      
      // Clean up mount directory if it exists
      try {
        await execAsync(`sudo rm -rf ${mountPath}`);
        logger.info(`Cleaned up mount directory: ${mountPath}`);
      } catch (err) {
        // Directory might not exist or might be in use
      }
      
      logger.info(`Unmounted Azure storage at ${mountPath}`);
      return true;
    } catch (error) {
      logger.error(`Failed to unmount Azure storage: ${(error as Error).message}`);
      return false;
    }
  }
  
  /**
   * Delete Azure storage configuration
   */
  public async deleteAzureStorage(storageName: string): Promise<boolean> {
    try {
      const remoteName = storageName.startsWith('azure-') 
        ? storageName 
        : `azure-${storageName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
      
      logger.info(`Deleting Azure storage configuration: ${remoteName}`);
      
      // Check all mounts (not just configured ones) and unmount matching ones
      try {
        const { stdout } = await execAsync('mount | grep "fuse.rclone"');
        const lines = stdout.split('\n').filter(line => line.trim());
        
        for (const line of lines) {
          // Check if this mount line contains our remote name
          if (line.includes(remoteName)) {
            const match = line.match(/on\s+(\S+)\s+type/);
            if (match && match[1]) {
              logger.info(`Found orphaned mount at ${match[1]}, unmounting...`);
              await this.unmountAzureStorage(match[1]);
            }
          }
        }
      } catch (err) {
        // No mounts found, continue
      }
      
      // Also check known mount paths
      const possibleMountPaths = [
        `/mnt/${remoteName}`,
        `/mnt/azure-${storageName.toLowerCase()}`,
        `/mnt/azure-crime` // Specifically for this case
      ];
      
      for (const mountPath of possibleMountPaths) {
        try {
          const { stdout } = await execAsync(`mount | grep "${mountPath}"`);
          if (stdout) {
            logger.info(`Found mount at ${mountPath}, unmounting...`);
            await this.unmountAzureStorage(mountPath);
          }
        } catch (err) {
          // Mount not found at this path, continue
        }
      }
      
      // Delete configuration if it exists
      try {
        await execAsync(`rclone config delete "${remoteName}"`);
        logger.info(`Deleted rclone configuration for ${remoteName}`);
      } catch (err) {
        logger.info(`No rclone configuration found for ${remoteName} (may have been deleted already)`);
      }
      
      logger.info(`Successfully cleaned up Azure storage: ${remoteName}`);
      return true;
    } catch (error) {
      logger.error('Failed to delete Azure storage', {
        error: error instanceof Error ? error.message : error,
        stack: error instanceof Error ? error.stack : undefined,
        storageName
      });
      return false;
    }
  }
  
  /**
   * Clean up orphaned Azure mounts (mounts without rclone config)
   */
  public async cleanupOrphanedMounts(): Promise<void> {
    try {
      logger.info('Cleaning up orphaned Azure mounts...');
      
      // Get all rclone mounts
      const { stdout: mountOutput } = await execAsync('mount | grep "fuse.rclone.*azure"').catch(() => ({ stdout: '' }));
      if (!mountOutput) {
        logger.info('No Azure mounts found');
        return;
      }
      
      // Get configured remotes
      const { stdout: remotesOutput } = await execAsync('rclone listremotes').catch(() => ({ stdout: '' }));
      const configuredRemotes = remotesOutput.split('\n')
        .filter(line => line.trim())
        .map(line => line.replace(':', ''));
      
      // Check each mount
      const lines = mountOutput.split('\n').filter(line => line.trim());
      for (const line of lines) {
        const match = line.match(/^([^:]+):[^\s]*\s+on\s+(\S+)/);
        if (match) {
          const [, remoteName, mountPath] = match;
          
          // If this remote is not in the configured list, it's orphaned
          if (!configuredRemotes.includes(remoteName)) {
            logger.info(`Found orphaned mount: ${remoteName} at ${mountPath}`);
            await this.unmountAzureStorage(mountPath);
          }
        }
      }
      
      logger.info('Orphaned mount cleanup complete');
    } catch (error) {
      logger.error('Failed to cleanup orphaned mounts', {
        error: error instanceof Error ? error.message : error,
        stack: error instanceof Error ? error.stack : undefined
      });
    }
  }
  
  /**
   * Test Azure storage access
   */
  private async testAzureAccess(remoteName: string, containerName: string): Promise<boolean> {
    const command = `rclone lsd ${remoteName}:${containerName}`;
    try {
      const { stdout } = await execAsync(`${command} 2>&1`);
      if (stdout.includes('error') || stdout.includes('failed')) {
        logger.error('Azure access test reported errors', { stdout, command });
        throw new Error(stdout.trim() || 'Azure access test reported errors');
      }
      return true;
    } catch (error: unknown) {
      const { message, stderr, stdout } = this.getExecErrorDetails(error);
      logger.error('Azure access test failed', {
        command,
        error: message,
        stderr,
        stdout
      });
      throw new Error(stderr || stdout || message);
    }
  }
  
  /**
   * Update rclone configuration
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
   * Get account name from config
   */
  private async getAccountNameFromConfig(remoteName: string): Promise<string> {
    try {
      const config = fs.readFileSync(this.configPath, 'utf-8');
      const lines = config.split('\n');
      const startIdx = lines.findIndex(line => line === `[${remoteName}]`);
      
      if (startIdx !== -1) {
        for (let i = startIdx + 1; i < lines.length && !lines[i].startsWith('['); i++) {
          if (lines[i].startsWith('account = ')) {
            return lines[i].replace('account = ', '').trim();
          }
        }
      }
    } catch (error) {
      logger.error('Failed to read account from config:', error);
    }
    return 'Unknown';
  }

  private getExecErrorDetails(error: unknown): { message: string; stderr?: string; stdout?: string } {
    if (typeof error === 'object' && error !== null) {
      const stderr = (error as { stderr?: unknown }).stderr;
      const stdout = (error as { stdout?: unknown }).stdout;
      const message = (error as { message?: unknown }).message;
      return {
        message: typeof message === 'string' ? message : String(message ?? 'Command failed'),
        stderr: typeof stderr === 'string' ? stderr : undefined,
        stdout: typeof stdout === 'string' ? stdout : undefined,
      };
    }
    return {
      message: typeof error === 'string' ? error : 'Command failed',
    };
  }
  
  /**
   * List containers in Azure storage account
   */
  public async listContainers(accountName: string, accountKey: string): Promise<string[]> {
    try {
      // Create temporary remote to list containers
      const tempRemote = `temp-azure-${Date.now()}`;
      const config = `[${tempRemote}]\ntype = azureblob\naccount = ${accountName}\nkey = ${accountKey}\n\n`;
      
      await this.updateRcloneConfig(tempRemote, config);
      
      const { stdout } = await execAsync(`rclone lsd ${tempRemote}: 2>&1`);
      
      // Clean up temp remote
      await execAsync(`rclone config delete "${tempRemote}"`).catch(() => {});
      
      // Parse container names
      const containers = stdout.split('\n')
        .filter(line => line.trim())
        .map(line => {
          const match = line.match(/\s+\d+\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\s+(.+)/);
          return match ? match[1] : null;
        })
        .filter(Boolean) as string[];
      
      return containers;
    } catch (error) {
      logger.error('Failed to list containers:', error);
      return [];
    }
  }
}

export default AzureStorageMount;

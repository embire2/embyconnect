import { Router, Response, RequestHandler, Request } from 'express';
import { exec } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import { AuthRequest } from '../middleware/auth';
import { logger } from '../utils/logger';

const execAsync = promisify(exec);

interface MountedDrive {
  path: string;
  name: string;
  type: string;
  available: boolean;
  freeSpace?: number;
  totalSpace?: number;
}

interface CheckPathRequestBody {
  seriesName: string;
  seasonNumber?: number;
}

interface ExistingPath {
  drive: string;
  path: string;
  exists: boolean;
}

interface CheckPathResponse {
  seriesName: string;
  seasonNumber?: number;
  existingPaths: ExistingPath[];
  found: boolean;
}

async function getMountedDrives(): Promise<MountedDrive[]> {
  try {
    // Get all mounted filesystems
    const { stdout } = await execAsync('mount | grep -E "/mnt|/media" | grep -v snap');
    const lines = stdout.trim().split('\n').filter(line => line);

    const drives: MountedDrive[] = [];

    for (const line of lines) {
      // Parse mount output: source on /mount/point type fstype (options)
      const match = line.match(/^(.+?)\s+on\s+(.+?)\s+type\s+(.+?)\s+\(/);

      if (match) {
        const [, , mountPoint, fsType] = match;

        // Skip certain system mounts
        if (mountPoint.includes('snap') || mountPoint.includes('loop')) {
          continue;
        }

        // Get a friendly name from the mount point
        const name = path.basename(mountPoint)
          .replace(/^file-explorer-/, '')
          .replace(/^gdrive-/, 'GDrive: ')
          .replace(/^azure-/, 'Azure: ')
          .replace(/^smb-/, 'SMB: ')
          .replace(/-/g, ' ')
          .replace(/\b\w/g, l => l.toUpperCase());

        // Check if the mount is accessible
        let available = false;
        let freeSpace = 0;
        let totalSpace = 0;

        try {
          await fs.promises.access(mountPoint, fs.constants.R_OK | fs.constants.W_OK);
          available = true;

          // Try to get disk space (may not work for all mount types)
          try {
            const { stdout: dfOutput } = await execAsync(`df -B1 "${mountPoint}" | tail -1`);
            const dfParts = dfOutput.trim().split(/\s+/);
            if (dfParts.length >= 4) {
              totalSpace = parseInt(dfParts[1]) || 0;
              const used = parseInt(dfParts[2]) || 0;
              freeSpace = totalSpace - used;
            }
          } catch {
            // df might not work for some mount types
          }
        } catch {
          available = false;
        }

        drives.push({
          path: mountPoint,
          name,
          type: fsType,
          available,
          freeSpace,
          totalSpace
        });
      }
    }

    // Always include the default mount if it exists
    const defaultMount = '/mnt/emby-realitytv';
    if (!drives.some(d => d.path === defaultMount)) {
      try {
        await fs.promises.access(defaultMount, fs.constants.R_OK | fs.constants.W_OK);
        drives.unshift({
          path: defaultMount,
          name: 'Reality TV (Default)',
          type: 'cifs',
          available: true
        });
      } catch {
        // Default mount not available
      }
    }

    return drives;
  } catch (error) {
    logger.error('Failed to get mounted drives:', error);
    return [];
  }
}

export function createDrivesRouter(authMiddleware: RequestHandler): Router {
  const router = Router();

  // Get list of available mounted drives
  router.get<unknown, MountedDrive[]>('/available', authMiddleware, async (_req: AuthRequest, res: Response<MountedDrive[]>): Promise<void> => {
    try {
      const drives = await getMountedDrives();

      // Sort by availability and name
      drives.sort((a, b) => {
        if (a.available !== b.available) {
          return b.available ? 1 : -1;
        }
        return a.name.localeCompare(b.name);
      });

      logger.info(`Found ${drives.length} mounted drives, ${drives.filter(d => d.available).length} available`);
      res.json(drives);
    } catch (error) {
      logger.error('Failed to get available drives', error);
      res.status(500).json({ error: 'Failed to get available drives' });
    }
  });

  // Check if a specific path exists on any drive
  type CheckPathRequest = AuthRequest & Request<unknown, CheckPathResponse | { error: string }, CheckPathRequestBody>;

  router.post<unknown, CheckPathResponse | { error: string }, CheckPathRequestBody>(
    '/check-path',
    authMiddleware,
    async (req: CheckPathRequest, res: Response<CheckPathResponse | { error: string }>): Promise<void> => {
      try {
        const { seriesName, seasonNumber } = req.body;

        if (!seriesName) {
          res.status(400).json({ error: 'Series name is required' });
          return;
        }

        const drives = await getMountedDrives();
        const existingPaths: ExistingPath[] = [];

        for (const drive of drives.filter((d) => d.available)) {
          let checkPath = path.join(drive.path, seriesName);

          if (seasonNumber !== undefined) {
            checkPath = path.join(checkPath, `Season ${seasonNumber}`);
          }

          try {
            await fs.promises.access(checkPath, fs.constants.F_OK);
            existingPaths.push({
              drive: drive.name,
              path: checkPath,
              exists: true,
            });
          } catch {
            // Path doesn't exist on this drive
          }
        }

        res.json({
          seriesName,
          seasonNumber,
          existingPaths,
          found: existingPaths.length > 0,
        });
      } catch (error) {
        logger.error('Failed to check path', error);
        res.status(500).json({ error: 'Failed to check path' });
      }
    }
  );

  return router;
}

export default createDrivesRouter;

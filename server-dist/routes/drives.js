"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.createDrivesRouter = createDrivesRouter;
const express_1 = require("express");
const child_process_1 = require("child_process");
const util_1 = require("util");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const logger_1 = require("../utils/logger");
const execAsync = (0, util_1.promisify)(child_process_1.exec);
async function getMountedDrives() {
    try {
        // Get all mounted filesystems
        const { stdout } = await execAsync('mount | grep -E "/mnt|/media" | grep -v snap');
        const lines = stdout.trim().split('\n').filter(line => line);
        const drives = [];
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
                    }
                    catch {
                        // df might not work for some mount types
                    }
                }
                catch {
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
            }
            catch {
                // Default mount not available
            }
        }
        return drives;
    }
    catch (error) {
        logger_1.logger.error('Failed to get mounted drives:', error);
        return [];
    }
}
function createDrivesRouter(authMiddleware) {
    const router = (0, express_1.Router)();
    // Get list of available mounted drives
    router.get('/available', authMiddleware, async (_req, res) => {
        try {
            const drives = await getMountedDrives();
            // Sort by availability and name
            drives.sort((a, b) => {
                if (a.available !== b.available) {
                    return b.available ? 1 : -1;
                }
                return a.name.localeCompare(b.name);
            });
            logger_1.logger.info(`Found ${drives.length} mounted drives, ${drives.filter(d => d.available).length} available`);
            res.json(drives);
        }
        catch (error) {
            logger_1.logger.error('Failed to get available drives', error);
            res.status(500).json({ error: 'Failed to get available drives' });
        }
    });
    // Check if a specific path exists on any drive
    router.post('/check-path', authMiddleware, async (req, res) => {
        try {
            const { seriesName, seasonNumber } = req.body;
            if (!seriesName) {
                return res.status(400).json({ error: 'Series name is required' });
            }
            const drives = await getMountedDrives();
            const existingPaths = [];
            for (const drive of drives.filter(d => d.available)) {
                let checkPath = path.join(drive.path, seriesName);
                if (seasonNumber !== undefined) {
                    checkPath = path.join(checkPath, `Season ${seasonNumber}`);
                }
                try {
                    await fs.promises.access(checkPath, fs.constants.F_OK);
                    existingPaths.push({
                        drive: drive.name,
                        path: checkPath,
                        exists: true
                    });
                }
                catch {
                    // Path doesn't exist on this drive
                }
            }
            res.json({
                seriesName,
                seasonNumber,
                existingPaths,
                found: existingPaths.length > 0
            });
        }
        catch (error) {
            logger_1.logger.error('Failed to check path', error);
            res.status(500).json({ error: 'Failed to check path' });
        }
    });
    return router;
}
exports.default = createDrivesRouter;
//# sourceMappingURL=drives.js.map
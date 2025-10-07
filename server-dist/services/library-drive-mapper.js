"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.LibraryDriveMapper = void 0;
const path_1 = __importDefault(require("path"));
const logger_1 = require("../utils/logger");
class LibraryDriveMapper {
    db;
    driveManager;
    emby2Client;
    constructor(db, driveManager, emby2Client) {
        this.db = db;
        this.driveManager = driveManager;
        this.emby2Client = emby2Client;
        this.initializeDatabase();
    }
    initializeDatabase() {
        try {
            this.db.getDB().exec(`
        CREATE TABLE IF NOT EXISTS library_drive_mappings (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          library_id TEXT NOT NULL,
          library_name TEXT NOT NULL,
          library_type TEXT NOT NULL,
          drive_path TEXT NOT NULL,
          drive_name TEXT,
          destination_path TEXT,
          priority INTEGER DEFAULT 0,
          is_active BOOLEAN DEFAULT 1,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(library_id, drive_path)
        )
      `);
            try {
                const columns = this.db.getDB().prepare('PRAGMA table_info(library_drive_mappings)').all();
                const hasDestination = columns.some(col => col.name === 'destination_path');
                if (!hasDestination) {
                    this.db.getDB().exec('ALTER TABLE library_drive_mappings ADD COLUMN destination_path TEXT');
                    logger_1.logger.info('Added destination_path column to library_drive_mappings table');
                }
            }
            catch (error) {
                logger_1.logger.warn('Unable to verify destination_path column on library_drive_mappings:', error);
            }
            // Create index for faster lookups
            this.db.getDB().exec(`
        CREATE INDEX IF NOT EXISTS idx_library_drive_active 
        ON library_drive_mappings(library_id, is_active)
      `);
            logger_1.logger.info('Library-Drive mapping database initialized');
        }
        catch (error) {
            logger_1.logger.error('Failed to initialize library-drive mapping database:', error);
        }
    }
    /**
     * Get all available libraries from Emby 2
     */
    async getEmby2Libraries() {
        if (!this.emby2Client) {
            throw new Error('Emby 2 client not configured');
        }
        try {
            const libraries = await this.emby2Client.getLibraries();
            return libraries.map((lib) => ({
                id: lib.Id,
                name: lib.Name,
                type: lib.CollectionType || lib.Type || 'Mixed',
                itemCount: lib.ChildCount || 0
            }));
        }
        catch (error) {
            logger_1.logger.error('Failed to fetch Emby 2 libraries:', error);
            throw error;
        }
    }
    /**
     * Create or update a library-drive mapping
     */
    createMapping(mapping) {
        try {
            const resolvedDrivePath = path_1.default.resolve(mapping.drivePath);
            let destinationPath = mapping.destinationPath;
            if (mapping.relativePath && mapping.relativePath !== '.') {
                const sanitized = mapping.relativePath.replace(/^[\/]+/, '').trim();
                if (sanitized.length > 0) {
                    destinationPath = path_1.default.join(resolvedDrivePath, sanitized);
                }
            }
            if (!destinationPath) {
                destinationPath = resolvedDrivePath;
            }
            else {
                destinationPath = path_1.default.resolve(destinationPath);
                if (!destinationPath.startsWith(resolvedDrivePath)) {
                    throw new Error(`Destination path must reside within the selected drive (${resolvedDrivePath})`);
                }
            }
            const stmt = this.db.getDB().prepare(`
        INSERT INTO library_drive_mappings (
          library_id, library_name, library_type, 
          drive_path, drive_name, destination_path, priority, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(library_id, drive_path) 
        DO UPDATE SET 
          library_name = excluded.library_name,
          library_type = excluded.library_type,
          drive_name = excluded.drive_name,
          destination_path = excluded.destination_path,
          priority = excluded.priority,
          is_active = excluded.is_active,
          updated_at = CURRENT_TIMESTAMP
        RETURNING *
      `);
            const result = stmt.get(mapping.libraryId, mapping.libraryName, mapping.libraryType, mapping.drivePath, mapping.driveName || null, destinationPath, mapping.priority || 0, mapping.isActive ? 1 : 0);
            logger_1.logger.info(`Created/updated mapping: ${mapping.libraryName} -> ${mapping.drivePath}`);
            return this.formatMapping(result);
        }
        catch (error) {
            logger_1.logger.error('Failed to create library-drive mapping:', error);
            throw error;
        }
    }
    /**
     * Get all mappings
     */
    getAllMappings() {
        try {
            const stmt = this.db.getDB().prepare(`
        SELECT * FROM library_drive_mappings 
        ORDER BY library_name, priority
      `);
            const results = stmt.all();
            return results.map(row => this.formatMapping(row));
        }
        catch (error) {
            logger_1.logger.error('Failed to get library-drive mappings:', error);
            return [];
        }
    }
    /**
     * Get active mappings for a specific library
     */
    getMappingsForLibrary(libraryId) {
        try {
            const stmt = this.db.getDB().prepare(`
        SELECT * FROM library_drive_mappings 
        WHERE library_id = ? AND is_active = 1
        ORDER BY priority
      `);
            const results = stmt.all(libraryId);
            return results.map(row => this.formatMapping(row));
        }
        catch (error) {
            logger_1.logger.error(`Failed to get mappings for library ${libraryId}:`, error);
            return [];
        }
    }
    /**
     * Get the best drive for a library (considering space and priority)
     */
    async getBestDriveForLibrary(libraryId) {
        try {
            const mappings = this.getMappingsForLibrary(libraryId);
            if (mappings.length === 0) {
                logger_1.logger.warn(`No drive mappings found for library ${libraryId}`);
                return null;
            }
            // Check each mapped drive in priority order
            for (const mapping of mappings) {
                const driveInfo = await this.driveManager.getDriveInfo(mapping.drivePath);
                if (driveInfo?.isMounted && driveInfo.isWritable) {
                    // Check if drive has sufficient space (at least 1GB free)
                    if (driveInfo.freeSpace > 1024 * 1024 * 1024) {
                        logger_1.logger.info(`Selected drive ${mapping.drivePath} for library ${libraryId}`);
                        return mapping.destinationPath || mapping.drivePath;
                    }
                }
            }
            // If no drives have space, return the first mounted one
            for (const mapping of mappings) {
                const info = await this.driveManager.getDriveInfo(mapping.drivePath);
                if (info?.isMounted && info.isWritable) {
                    return mapping.destinationPath || mapping.drivePath;
                }
            }
            return null;
        }
        catch (error) {
            logger_1.logger.error(`Failed to get best drive for library ${libraryId}:`, error);
            return null;
        }
    }
    /**
     * Get drive for content based on its type
     */
    async getDriveForContent(contentType, libraryId) {
        try {
            // First try to get drive based on specific library
            if (libraryId) {
                const drive = await this.getBestDriveForLibrary(libraryId);
                if (drive)
                    return drive;
            }
            // Fallback to content type matching
            const stmt = this.db.getDB().prepare(`
        SELECT DISTINCT drive_path, destination_path FROM library_drive_mappings 
        WHERE LOWER(library_type) = LOWER(?) AND is_active = 1
        ORDER BY priority
        LIMIT 1
      `);
            const result = stmt.get(contentType);
            if (result && result.drive_path) {
                const driveInfo = await this.driveManager.getDriveInfo(result.drive_path);
                if (driveInfo?.isMounted && driveInfo.isWritable) {
                    return result.destination_path || result.drive_path;
                }
            }
            // Final fallback: return any available drive
            const allDrives = await this.driveManager.getAllDrives();
            const availableDrive = allDrives.find(d => d.isMounted && d.isWritable);
            return availableDrive?.path || null;
        }
        catch (error) {
            logger_1.logger.error(`Failed to get drive for content type ${contentType}:`, error);
            return null;
        }
    }
    /**
     * Delete a mapping
     */
    deleteMapping(id) {
        try {
            const stmt = this.db.getDB().prepare('DELETE FROM library_drive_mappings WHERE id = ?');
            const result = stmt.run(id);
            return result.changes > 0;
        }
        catch (error) {
            logger_1.logger.error(`Failed to delete mapping ${id}:`, error);
            return false;
        }
    }
    deactivateMappingsForDrive(drivePath) {
        try {
            const stmt = this.db.getDB().prepare(`
        UPDATE library_drive_mappings
        SET is_active = 0, updated_at = CURRENT_TIMESTAMP
        WHERE drive_path = ?
      `);
            const result = stmt.run(drivePath);
            if (result.changes > 0) {
                logger_1.logger.info(`Deactivated ${result.changes} mappings for drive ${drivePath}`);
            }
            return result.changes || 0;
        }
        catch (error) {
            logger_1.logger.error(`Failed to deactivate mappings for drive ${drivePath}:`, error);
            return 0;
        }
    }
    /**
     * Toggle mapping active status
     */
    toggleMappingStatus(id) {
        try {
            const stmt = this.db.getDB().prepare(`
        UPDATE library_drive_mappings 
        SET is_active = NOT is_active, updated_at = CURRENT_TIMESTAMP 
        WHERE id = ?
      `);
            const result = stmt.run(id);
            return result.changes > 0;
        }
        catch (error) {
            logger_1.logger.error(`Failed to toggle mapping ${id}:`, error);
            return false;
        }
    }
    /**
     * Get drive statistics with assigned libraries
     */
    async getDriveStatistics() {
        try {
            const allDrives = await this.driveManager.getAllDrives();
            const mappings = this.getAllMappings();
            const stats = [];
            for (const drive of allDrives) {
                if (!drive.isMounted)
                    continue;
                const assignedLibraries = mappings
                    .filter(m => m.drivePath === drive.path && m.isActive)
                    .map(m => m.libraryName);
                stats.push({
                    drivePath: drive.path,
                    driveName: drive.name,
                    assignedLibraries,
                    totalSpace: drive.totalSpace,
                    freeSpace: drive.freeSpace,
                    usedSpace: drive.usedSpace,
                    percentUsed: drive.percentUsed
                });
            }
            return stats;
        }
        catch (error) {
            logger_1.logger.error('Failed to get drive statistics:', error);
            return [];
        }
    }
    /**
     * Auto-assign libraries to drives based on available space
     */
    async autoAssignLibraries() {
        try {
            const libraries = await this.getEmby2Libraries();
            const drives = await this.driveManager.getAllDrives();
            const mountedDrives = drives.filter(d => d.isMounted && d.isWritable);
            if (mountedDrives.length === 0) {
                throw new Error('No writable drives available');
            }
            // Sort drives by free space
            mountedDrives.sort((a, b) => b.freeSpace - a.freeSpace);
            // Assign libraries based on type preferences
            const typePreferences = {
                'movies': ['movies', 'films', 'cinema'],
                'tvshows': ['shows', 'series', 'tv'],
                'music': ['music', 'audio'],
                'photos': ['photos', 'pictures', 'images']
            };
            for (const library of libraries) {
                const libraryType = library.type?.toLowerCase() || 'mixed';
                // Find best matching drive based on name
                let selectedDrive = mountedDrives[0]; // Default to drive with most space
                for (const drive of mountedDrives) {
                    const driveName = drive.name.toLowerCase();
                    // Check if drive name matches library type
                    for (const [type, keywords] of Object.entries(typePreferences)) {
                        if (libraryType.includes(type) || keywords.some(k => libraryType.includes(k))) {
                            if (keywords.some(k => driveName.includes(k))) {
                                selectedDrive = drive;
                                break;
                            }
                        }
                    }
                }
                // Create mapping
                this.createMapping({
                    libraryId: library.id,
                    libraryName: library.name,
                    libraryType: library.type,
                    drivePath: selectedDrive.path,
                    driveName: selectedDrive.name,
                    priority: 0,
                    isActive: true
                });
            }
            logger_1.logger.info('Auto-assigned libraries to drives');
        }
        catch (error) {
            logger_1.logger.error('Failed to auto-assign libraries:', error);
            throw error;
        }
    }
    resolveDestinationForLibrary(libraryId) {
        const mappings = this.getMappingsForLibrary(libraryId);
        for (const mapping of mappings) {
            if (mapping.isActive) {
                return mapping.destinationPath || mapping.drivePath;
            }
        }
        return null;
    }
    formatMapping(row) {
        const drivePath = row.drive_path;
        const destinationPath = row.destination_path || drivePath;
        const relativePathRaw = path_1.default.relative(path_1.default.resolve(drivePath), path_1.default.resolve(destinationPath));
        const relativePath = !relativePathRaw || relativePathRaw === '' ? '' : relativePathRaw;
        return {
            id: row.id,
            libraryId: row.library_id,
            libraryName: row.library_name,
            libraryType: row.library_type,
            drivePath,
            driveName: row.drive_name,
            destinationPath,
            relativePath,
            priority: row.priority,
            isActive: Boolean(row.is_active),
            createdAt: new Date(row.created_at),
            updatedAt: new Date(row.updated_at)
        };
    }
}
exports.LibraryDriveMapper = LibraryDriveMapper;
exports.default = LibraryDriveMapper;
//# sourceMappingURL=library-drive-mapper.js.map
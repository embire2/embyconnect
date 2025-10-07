import path from 'path';
import { DatabaseService, LibraryDriveMappingRecord } from './database';
import { DriveManager } from './drive-manager';
import { EmbyClient } from './emby-client';
import { logger } from '../utils/logger';

export interface LibraryDriveMapping {
  id?: number;
  libraryId: string;
  libraryName: string;
  libraryType: string; // Movies, Series, Music, etc.
  drivePath: string;
  driveName?: string;
  destinationPath?: string;
  relativePath?: string;
  priority: number; // For fallback ordering
  isActive: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface DriveStats {
  drivePath: string;
  driveName: string;
  assignedLibraries: string[];
  totalSpace: number;
  freeSpace: number;
  usedSpace: number;
  percentUsed: number;
}

export class LibraryDriveMapper {
  private db: DatabaseService;
  private driveManager: DriveManager;
  private emby2Client?: EmbyClient;

  constructor(db: DatabaseService, driveManager: DriveManager, emby2Client?: EmbyClient) {
    this.db = db;
    this.driveManager = driveManager;
    this.emby2Client = emby2Client;
  }

  /**
   * Get all available libraries from Emby 2
   */
  public async getEmby2Libraries(): Promise<Array<{ id: string; name: string; type: string; itemCount: number }>> {
    if (!this.emby2Client) {
      throw new Error('Emby 2 client not configured');
    }

    try {
      const libraries = await this.emby2Client.getLibraries();
      return libraries.map((lib) => ({
        id: lib.Id,
        name: lib.Name,
        type: lib.CollectionType || lib.Type || 'Mixed',
        itemCount: lib.ChildCount || 0,
      }));
    } catch (error: unknown) {
      logger.error('Failed to fetch Emby 2 libraries:', error);
      throw error;
    }
  }

  /**
   * Create or update a library-drive mapping
   */
  public async createMapping(mapping: LibraryDriveMapping & { relativePath?: string }): Promise<LibraryDriveMapping> {
    try {
      const resolvedDrivePath = path.resolve(mapping.drivePath);

      let destinationPath = mapping.destinationPath;
      if (mapping.relativePath && mapping.relativePath !== '.') {
        const sanitized = mapping.relativePath.replace(/^[/\\]+/, '').trim();
        if (sanitized.length > 0) {
          destinationPath = path.join(resolvedDrivePath, sanitized);
        }
      }

      if (!destinationPath) {
        destinationPath = resolvedDrivePath;
      } else {
        destinationPath = path.resolve(destinationPath);
        if (!destinationPath.startsWith(resolvedDrivePath)) {
          throw new Error(`Destination path must reside within the selected drive (${resolvedDrivePath})`);
        }
      }

      const record = await this.db.upsertLibraryDriveMapping({
        libraryId: mapping.libraryId,
        libraryName: mapping.libraryName,
        libraryType: mapping.libraryType,
        drivePath: mapping.drivePath,
        driveName: mapping.driveName || null,
        destinationPath,
        priority: mapping.priority ?? 0,
        isActive: mapping.isActive,
      });

      logger.info(`Created/updated mapping: ${mapping.libraryName} -> ${mapping.drivePath}`);
      return this.formatMapping(record);
    } catch (error) {
      logger.error('Failed to create library-drive mapping:', error);
      throw error;
    }
  }

  /**
   * Get all mappings
   */
  public async getAllMappings(): Promise<LibraryDriveMapping[]> {
    try {
      const results = await this.db.getLibraryDriveMappings();
      return results.map((record) => this.formatMapping(record));
    } catch (error) {
      logger.error('Failed to get library-drive mappings:', error);
      return [];
    }
  }

  /**
   * Get active mappings for a specific library
   */
  public async getMappingsForLibrary(libraryId: string): Promise<LibraryDriveMapping[]> {
    try {
      const results = await this.db.getLibraryDriveMappings({ libraryId, activeOnly: true });
      return results.map((record) => this.formatMapping(record));
    } catch (error) {
      logger.error(`Failed to get mappings for library ${libraryId}:`, error);
      return [];
    }
  }

  /**
   * Get the best drive for a library (considering space and priority)
   */
  public async getBestDriveForLibrary(libraryId: string): Promise<string | null> {
    try {
      const mappings = await this.getMappingsForLibrary(libraryId);
      if (mappings.length === 0) {
        logger.warn(`No drive mappings found for library ${libraryId}`);
        return null;
      }

      // Check each mapped drive in priority order
      for (const mapping of mappings) {
        const driveInfo = await this.driveManager.getDriveInfo(mapping.drivePath);
        
        if (driveInfo?.isMounted && driveInfo.isWritable) {
          // Check if drive has sufficient space (at least 1GB free)
          if (driveInfo.freeSpace > 1024 * 1024 * 1024) {
            logger.info(`Selected drive ${mapping.drivePath} for library ${libraryId}`);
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
    } catch (error) {
      logger.error(`Failed to get best drive for library ${libraryId}:`, error);
      return null;
    }
  }

  /**
   * Get drive for content based on its type
   */
  public async getDriveForContent(contentType: string, libraryId?: string): Promise<string | null> {
    try {
      // First try to get drive based on specific library
      if (libraryId) {
        const drive = await this.getBestDriveForLibrary(libraryId);
      if (drive) return drive;
      }

      const matches = await this.db.getLibraryDriveMappings({ contentType, activeOnly: true, limit: 1 });
      const result = matches[0];
      if (result?.drivePath) {
        const driveInfo = await this.driveManager.getDriveInfo(result.drivePath);
        if (driveInfo?.isMounted && driveInfo.isWritable) {
          return result.destinationPath || result.drivePath;
        }
      }

      // Final fallback: return any available drive
      const allDrives = await this.driveManager.getAllDrives();
      const availableDrive = allDrives.find(d => d.isMounted && d.isWritable);
      return availableDrive?.path || null;
    } catch (error) {
      logger.error(`Failed to get drive for content type ${contentType}:`, error);
      return null;
    }
  }

  /**
   * Delete a mapping
   */
  public async deleteMapping(id: number): Promise<boolean> {
    try {
      return await this.db.deleteLibraryDriveMapping(id);
    } catch (error) {
      logger.error(`Failed to delete mapping ${id}:`, error);
      return false;
    }
  }

  public async deactivateMappingsForDrive(drivePath: string): Promise<number> {
    try {
      const changes = await this.db.deactivateLibraryDriveMappingsForDrive(drivePath);
      if (changes > 0) {
        logger.info(`Deactivated ${changes} mappings for drive ${drivePath}`);
      }
      return changes;
    } catch (error) {
      logger.error(`Failed to deactivate mappings for drive ${drivePath}:`, error);
      return 0;
    }
  }

  /**
   * Toggle mapping active status
   */
  public async toggleMappingStatus(id: number): Promise<boolean> {
    try {
      return await this.db.toggleLibraryDriveMapping(id);
    } catch (error) {
      logger.error(`Failed to toggle mapping ${id}:`, error);
      return false;
    }
  }

  /**
   * Get drive statistics with assigned libraries
   */
  public async getDriveStatistics(): Promise<DriveStats[]> {
    try {
      const allDrives = await this.driveManager.getAllDrives();
      const mappings = await this.getAllMappings();
      
      const stats: DriveStats[] = [];
      
      for (const drive of allDrives) {
        if (!drive.isMounted) continue;
        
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
    } catch (error) {
      logger.error('Failed to get drive statistics:', error);
      return [];
    }
  }

  /**
   * Auto-assign libraries to drives based on available space
   */
  public async autoAssignLibraries(): Promise<void> {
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
      const typePreferences: Record<string, string[]> = {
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
        await this.createMapping({
          libraryId: library.id,
          libraryName: library.name,
          libraryType: library.type,
          drivePath: selectedDrive.path,
          driveName: selectedDrive.name,
          priority: 0,
          isActive: true
        });
      }

      logger.info('Auto-assigned libraries to drives');
    } catch (error) {
      logger.error('Failed to auto-assign libraries:', error);
      throw error;
    }
  }

  public async resolveDestinationForLibrary(libraryId: string): Promise<string | null> {
    const mappings = await this.getMappingsForLibrary(libraryId);
    for (const mapping of mappings) {
      if (mapping.isActive) {
        return mapping.destinationPath || mapping.drivePath;
      }
    }
    return null;
  }

  private formatMapping(record: LibraryDriveMappingRecord): LibraryDriveMapping {
    const drivePath = record.drivePath;
    const destinationPath = record.destinationPath || drivePath;
    const relativePathRaw = path.relative(path.resolve(drivePath), path.resolve(destinationPath));
    const relativePath = !relativePathRaw || relativePathRaw === '' ? '' : relativePathRaw;

    return {
      id: record.id,
      libraryId: record.libraryId,
      libraryName: record.libraryName,
      libraryType: record.libraryType,
      drivePath,
      driveName: record.driveName,
      destinationPath,
      relativePath,
      priority: record.priority,
      isActive: record.isActive,
      createdAt: new Date(record.createdAt),
      updatedAt: new Date(record.updatedAt)
    };
  }
}

export default LibraryDriveMapper;

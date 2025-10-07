import { useQuery } from '@tanstack/react-query';
import { driveApi } from '../lib/api';
import { useEffect, useState } from 'react';

export interface DirectoryEntry {
  name: string;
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

export const useDriveDirectory = (drivePath: string, relativePath: string, enabled: boolean) => {
  const [currentRelativePath, setCurrentRelativePath] = useState(relativePath);

  useEffect(() => {
    if (enabled) {
      setCurrentRelativePath(relativePath);
    }
  }, [relativePath, enabled]);

  const query = useQuery<DirectoryListing>({
    queryKey: ['drive-directory', drivePath, currentRelativePath],
    queryFn: async () => {
      return driveApi.browseDrive(drivePath, currentRelativePath);
    },
    enabled: enabled && Boolean(drivePath),
    staleTime: 0,
    cacheTime: 0
  });

  return {
    listing: query.data ?? null,
    loading: query.isLoading,
    error: query.error,
    refetch: query.refetch,
    navigate: (nextRelativePath: string) => {
      setCurrentRelativePath(nextRelativePath);
    }
  };
};

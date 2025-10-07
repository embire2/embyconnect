import React from 'react';
import { Folder, ChevronRight, Loader2 } from 'lucide-react';

interface DirectoryEntry {
  name: string;
  relativePath: string;
  hasSubdirectories: boolean;
}

interface BreadcrumbEntry {
  name: string;
  relativePath: string;
}

interface DirectoryListing {
  basePath: string;
  currentPath: string;
  relativePath: string;
  directories: DirectoryEntry[];
  breadcrumbs: BreadcrumbEntry[];
}

interface DirectoryBrowserModalProps {
  isOpen: boolean;
  drivePath: string;
  listing: DirectoryListing | null;
  loading: boolean;
  onClose: () => void;
  onNavigate: (relativePath: string) => void;
  onSelect: (relativePath: string) => void;
}

const DirectoryBrowserModal: React.FC<DirectoryBrowserModalProps> = ({
  isOpen,
  drivePath,
  listing,
  loading,
  onClose,
  onNavigate,
  onSelect
}) => {
  if (!isOpen) return null;

  const relativePath = listing?.relativePath || '';
  const breadcrumbs = listing?.breadcrumbs || [];
  const directories = listing?.directories || [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-2xl rounded-lg bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-lg font-semibold text-gray-900">Select Folder</h3>
            <p className="text-xs text-gray-600">Drive: <code className="font-mono">{drivePath}</code></p>
          </div>
          <button
            onClick={onClose}
            className="rounded border border-gray-300 px-3 py-1 text-sm text-gray-700 hover:bg-gray-100"
          >
            Close
          </button>
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm text-gray-600">
          {breadcrumbs.map((crumb, index) => (
            <React.Fragment key={crumb.relativePath || 'root'}>
              <button
                onClick={() => onNavigate(crumb.relativePath)}
                className="text-blue-600 hover:underline"
              >
                {index === 0 ? crumb.name || '/' : crumb.name}
              </button>
              {index < breadcrumbs.length - 1 && (
                <ChevronRight className="h-3 w-3 text-gray-400" />
              )}
            </React.Fragment>
          ))}
        </div>

        <div className="rounded border border-gray-200 max-h-64 overflow-y-auto">
          {loading ? (
            <div className="flex h-32 items-center justify-center text-gray-500">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span className="ml-2 text-sm">Loading folders…</span>
            </div>
          ) : directories.length === 0 ? (
            <div className="p-4 text-sm text-gray-500">No subfolders found here.</div>
          ) : (
            <ul>
              {directories.map((dir) => (
                <li
                  key={dir.relativePath}
                  className="flex items-center justify-between border-b border-gray-100 px-4 py-2 hover:bg-gray-50"
                >
                  <button
                    onClick={() => onNavigate(dir.relativePath)}
                    className="flex items-center gap-2 text-sm text-blue-600"
                  >
                    <Folder className="h-4 w-4" />
                    {dir.name}
                    {dir.hasSubdirectories && (
                      <span className="text-[11px] text-gray-400">(has subfolders)</span>
                    )}
                  </button>
                  <button
                    onClick={() => onSelect(dir.relativePath)}
                    className="text-xs text-blue-600 hover:underline"
                  >
                    Use
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="mt-4 flex items-center justify-between text-xs text-gray-500">
          <div>
            Current selection: <code className="font-mono">/{relativePath}</code>
          </div>
          <button
            onClick={() => onSelect(relativePath)}
            className="rounded bg-blue-600 px-3 py-1 text-sm font-medium text-white hover:bg-blue-700"
          >
            Use This Folder
          </button>
        </div>
      </div>
    </div>
  );
};

export default DirectoryBrowserModal;

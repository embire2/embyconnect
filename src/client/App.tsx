import React, { useEffect } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuthStore } from './stores/auth';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import HierarchicalContentPage from './pages/HierarchicalContentPage';
import LiveSearchWithLibraries from './pages/LiveSearchWithLibraries';
import EnhancedContentPageFixed from './pages/EnhancedContentPageFixed';
import SyncedContentPage from './pages/SyncedContentPage';
import SyncJobsPage from './pages/SyncJobsPage';
import SettingsPage from './pages/SettingsPage';
import DownloadDashboard from './pages/DownloadDashboard';
import MissingEpisodeFinder from './pages/MissingEpisodeFinder';
import GoogleDriveSetup from './pages/GoogleDriveSetup';
import SimpleDriveMountPage from './pages/SimpleDriveMountPage';
import { RcloneMonitor } from './pages/RcloneMonitor';
import { AzureStoragePage } from './pages/AzureStoragePage';
import AllDrivesPage from './pages/AllDrivesPage';
import Layout from './components/Layout';

function App() {
  const { isAuthenticated, isLoading, checkAuth } = useAuthStore();

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600 mx-auto mb-4"></div>
          <p>Loading...</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/content" element={<EnhancedContentPageFixed />} />
        <Route path="/downloads" element={<DownloadDashboard />} />
        <Route path="/missing-episodes" element={<MissingEpisodeFinder />} />
        <Route path="/gdrive-setup" element={<GoogleDriveSetup />} />
        <Route path="/drive-mount" element={<SimpleDriveMountPage />} />
        <Route path="/drives/all" element={<AllDrivesPage />} />
        <Route path="/rclone-monitor" element={<RcloneMonitor />} />
        <Route path="/azure-storage" element={<AzureStoragePage />} />
        <Route path="/synced" element={<SyncedContentPage />} />
        <Route path="/live-search" element={<LiveSearchWithLibraries />} />
        <Route path="/content-hier" element={<HierarchicalContentPage />} />
        <Route path="/sync-jobs" element={<SyncJobsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </Layout>
  );
}

export default App;

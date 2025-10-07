import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { 
  CheckCircle, 
  XCircle, 
  Clock, 
  RefreshCw,
  Calendar,
  Activity
} from 'lucide-react';
import { syncApi, SyncJob } from '../lib/api';

const SyncJobsPage: React.FC = () => {
  const { data: jobs, isLoading } = useQuery({
    queryKey: ['syncJobs'],
    queryFn: syncApi.getSyncJobs,
    refetchInterval: 5000,
  });

  const getStatusIcon = (status: SyncJob['status']) => {
    switch (status) {
      case 'running':
        return <RefreshCw className="h-5 w-5 text-blue-600 animate-spin" />;
      case 'completed':
        return <CheckCircle className="h-5 w-5 text-green-600" />;
      case 'failed':
        return <XCircle className="h-5 w-5 text-red-600" />;
      default:
        return <Clock className="h-5 w-5 text-gray-400" />;
    }
  };

  const getStatusBadge = (status: SyncJob['status']) => {
    const baseClasses = 'inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium';
    switch (status) {
      case 'running':
        return `${baseClasses} bg-blue-100 text-blue-800`;
      case 'completed':
        return `${baseClasses} bg-green-100 text-green-800`;
      case 'failed':
        return `${baseClasses} bg-red-100 text-red-800`;
      default:
        return `${baseClasses} bg-gray-100 text-gray-800`;
    }
  };

  const formatDuration = (job: SyncJob) => {
    if (!job.started_at) return '-';
    
    const start = new Date(job.started_at).getTime();
    const end = job.completed_at ? new Date(job.completed_at).getTime() : Date.now();
    const duration = end - start;
    
    const seconds = Math.floor(duration / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    
    if (hours > 0) {
      return `${hours}h ${minutes % 60}m`;
    } else if (minutes > 0) {
      return `${minutes}m ${seconds % 60}s`;
    } else {
      return `${seconds}s`;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900">Sync Jobs</h1>
      </div>

      {isLoading ? (
        <div className="card">
          <p className="text-center text-gray-600">Loading sync jobs...</p>
        </div>
      ) : jobs && jobs.length > 0 ? (
        <div className="space-y-4">
          {jobs.map((job) => (
            <div key={job.id} className="card">
              <div className="flex items-start justify-between">
                <div className="flex items-start gap-4 flex-1">
                  <div className="flex-shrink-0 mt-1">
                    {getStatusIcon(job.status)}
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center gap-3 mb-2">
                      <h3 className="font-semibold text-gray-900">
                        Sync Job #{job.id.split('_')[1]}
                      </h3>
                      <span className={getStatusBadge(job.status)}>
                        {job.status}
                      </span>
                    </div>
                    
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
                      <div className="flex items-center gap-2 text-gray-600">
                        <Calendar className="h-4 w-4" />
                        <span>
                          {new Date(job.created_at).toLocaleString()}
                        </span>
                      </div>
                      
                      <div className="flex items-center gap-2 text-gray-600">
                        <Clock className="h-4 w-4" />
                        <span>Duration: {formatDuration(job)}</span>
                      </div>
                      
                      <div className="flex items-center gap-2 text-gray-600">
                        <Activity className="h-4 w-4" />
                        <span>
                          Progress: {job.items_processed}/{job.items_total}
                        </span>
                      </div>
                      
                      {job.items_total > 0 && (
                        <div className="flex items-center gap-2 text-gray-600">
                          <CheckCircle className="h-4 w-4" />
                          <span>
                            {Math.round((job.items_processed / job.items_total) * 100)}% Complete
                          </span>
                        </div>
                      )}
                    </div>

                    {job.status === 'running' && job.items_total > 0 && (
                      <div className="mt-3">
                        <div className="bg-gray-200 rounded-full h-2">
                          <div
                            className="bg-primary-600 h-2 rounded-full transition-all duration-300"
                            style={{
                              width: `${(job.items_processed / job.items_total) * 100}%`,
                            }}
                          />
                        </div>
                      </div>
                    )}

                    {job.error_message && (
                      <div className="mt-3 p-3 bg-red-50 border border-red-200 rounded-lg">
                        <p className="text-sm text-red-800">
                          Error: {job.error_message}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="card">
          <p className="text-center text-gray-600">
            No sync jobs yet. Run a sync from the dashboard to get started.
          </p>
        </div>
      )}
    </div>
  );
};

export default SyncJobsPage;
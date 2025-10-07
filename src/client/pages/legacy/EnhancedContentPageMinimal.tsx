import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { movieApi, contentApi, MovieLibrary, LatestMovie, ContentSearchResult } from '../lib/api';

const EnhancedContentPageMinimal: React.FC = () => {
  const queryClient = useQueryClient();
  const [searchQuery, setSearchQuery] = useState('');

  // Test API query
  const { data: libraries, isLoading: librariesLoading } = useQuery({
    queryKey: ['movieLibraries'],
    queryFn: movieApi.getLibraries,
  });

  const { data: testData, isLoading } = useQuery({
    queryKey: ['test'],
    queryFn: () => Promise.resolve({ message: 'Test query works' })
  });
  return (
    <div className="p-8">
      <h1 className="text-2xl font-bold">Enhanced Content Page</h1>
      <p>This is a minimal version to test if the component itself causes issues.</p>
      <div className="mt-4 space-y-4">
        <div className="border rounded-lg p-4">
          <h2 className="text-lg font-semibold">Search</h2>
          <input
            type="text"
            placeholder="Search for content..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full border rounded px-3 py-2 mt-2"
          />
        </div>
        <div className="border rounded-lg p-4">
          <h2 className="text-lg font-semibold">Content List</h2>
          {isLoading ? (
            <p>Loading test data...</p>
          ) : (
            <p>Test data: {testData?.message || 'No data'}</p>
          )}
          {librariesLoading ? (
            <p>Loading libraries...</p>
          ) : (
            <p>Found {libraries?.length || 0} movie libraries</p>
          )}
        </div>
      </div>
    </div>
  );
};

export default EnhancedContentPageMinimal;
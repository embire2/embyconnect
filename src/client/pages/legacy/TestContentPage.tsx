import React from 'react';

const TestContentPage: React.FC = () => {
  return (
    <div className="p-8">
      <h1 className="text-2xl font-bold">Test Content Page</h1>
      <p>This is a minimal test page to verify React rendering works.</p>
      <div className="mt-4">
        <button className="bg-blue-500 text-white px-4 py-2 rounded">
          Test Button
        </button>
      </div>
    </div>
  );
};

export default TestContentPage;
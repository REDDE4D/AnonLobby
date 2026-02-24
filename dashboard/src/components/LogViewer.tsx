import { useEffect, useRef } from 'react';

interface LogViewerProps {
  logs: string;
  isLoading: boolean;
  onRefresh: () => void;
}

export default function LogViewer({ logs, isLoading, onRefresh }: LogViewerProps) {
  const containerRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [logs]);

  const lineCount = logs ? logs.split('\n').filter(Boolean).length : 0;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs text-gray-500 dark:text-gray-400">
          {lineCount} line{lineCount !== 1 ? 's' : ''}
        </span>
        <button
          onClick={onRefresh}
          disabled={isLoading}
          className="text-xs text-blue-500 hover:text-blue-600 disabled:opacity-50 flex items-center gap-1"
        >
          <svg className={`w-3 h-3 ${isLoading ? 'animate-spin' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
          Refresh
        </button>
      </div>
      <pre
        ref={containerRef}
        className="bg-gray-900 text-gray-100 text-xs font-mono p-4 rounded-lg overflow-auto max-h-80 whitespace-pre-wrap break-all"
      >
        {logs || (isLoading ? 'Loading...' : 'No logs available')}
      </pre>
    </div>
  );
}

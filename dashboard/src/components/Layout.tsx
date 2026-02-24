import { useEffect, useRef, useState } from 'react';
import { Outlet, Navigate, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { useBot } from '../context/BotContext';
import { useSocket } from '../context/SocketContext';
import { setBotId } from '../api/client';
import Sidebar from './Sidebar';
import NotificationBell from './NotificationBell';

export default function Layout() {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { currentBot, hasBots, isLoading: botsLoading } = useBot();
  const { isConnected } = useSocket();
  const location = useLocation();
  const queryClient = useQueryClient();
  const previousBotIdRef = useRef<string | null>(null);

  // Sync current bot ID with API client and invalidate queries on bot change
  useEffect(() => {
    const newBotId = currentBot?.id || null;
    setBotId(newBotId);

    // If bot ID changed and we had a previous bot, invalidate all queries
    if (previousBotIdRef.current !== null && previousBotIdRef.current !== newBotId) {
      queryClient.invalidateQueries();
    }

    previousBotIdRef.current = newBotId;
  }, [currentBot?.id, queryClient]);

  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Auto-close sidebar on route change
  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  const isLoading = authLoading || botsLoading;

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f5f5f7] dark:bg-black">
        <div className="text-center animate-fade-in">
          <div className="w-12 h-12 mx-auto mb-4">
            <div className="w-full h-full rounded-xl bg-gradient-to-br from-blue-500 to-blue-600 flex items-center justify-center shadow-lg shadow-blue-500/25 animate-pulse">
              <svg className="w-7 h-7 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
              </svg>
            </div>
          </div>
          <p className="text-gray-500 dark:text-gray-400 text-sm font-medium">Loading...</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  // Allow access to bots page even without a selected bot
  const isBotManagementPage = location.pathname === '/bots';

  // Show no-bot-selected state for non-bots pages
  const showNoBotSelected = !hasBots && !isBotManagementPage;

  return (
    <div className="min-h-screen bg-[#f5f5f7] dark:bg-black flex">
      <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <main className="flex-1 p-4 md:p-8 overflow-auto">
        {/* Top bar with hamburger and notification bell */}
        <div className="flex items-center justify-between mb-4">
          <button
            onClick={() => setSidebarOpen(true)}
            className="md:hidden p-2 -ml-1 rounded-lg text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5"
            aria-label="Open menu"
          >
            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" />
            </svg>
          </button>
          <div className="hidden md:block" />
          <NotificationBell />
        </div>

        {/* WebSocket connection status indicator */}
        <div className="fixed bottom-4 right-4 z-30">
          <div
            className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium transition-all duration-300 ${
              isConnected
                ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400'
                : 'bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400'
            }`}
            title={isConnected ? 'Real-time updates active' : 'Real-time updates disconnected'}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                isConnected ? 'bg-green-500 animate-pulse' : 'bg-gray-400'
              }`}
            />
            {isConnected ? 'Live' : 'Offline'}
          </div>
        </div>
        <div className="max-w-7xl mx-auto animate-fade-in">
          {showNoBotSelected ? (
            <div className="flex flex-col items-center justify-center min-h-[60vh]">
              <div className="w-20 h-20 mb-6 bg-gray-100 dark:bg-white/5 rounded-full flex items-center justify-center">
                <svg className="w-10 h-10 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                </svg>
              </div>
              <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">No Bots Registered</h2>
              <p className="text-gray-500 dark:text-gray-400 mb-6 text-center max-w-md">
                Add your first bot to start managing your lobbies. You'll need the bot's API URL and Dashboard API key.
              </p>
              <a
                href="/bots"
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-500 hover:bg-blue-600 text-white rounded-xl font-medium transition-colors"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
                </svg>
                Add Your First Bot
              </a>
            </div>
          ) : (
            <Outlet />
          )}
        </div>
      </main>
    </div>
  );
}

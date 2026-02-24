import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { getBots } from '../api/botClient';
import type { Bot } from '../api/botClient';
import { useAuth } from './AuthContext';
import { setBotId } from '../api/client';

export interface BotContextValue {
  bots: Bot[];
  currentBot: Bot | null;
  setCurrentBot: (botId: string | null) => void;
  refreshBots: () => Promise<void>;
  isLoading: boolean;
  error: string | null;
  hasBots: boolean;
  isMultiBot: boolean;
}

const BotContext = createContext<BotContextValue | null>(null);

const CURRENT_BOT_KEY = 'dashboard_current_bot';

export function BotProvider({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const [bots, setBots] = useState<Bot[]>([]);
  const [currentBotId, setCurrentBotId] = useState<string | null>(() => {
    return localStorage.getItem(CURRENT_BOT_KEY);
  });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refreshBots = useCallback(async () => {
    // Don't fetch if not authenticated
    if (!isAuthenticated) {
      setIsLoading(false);
      return;
    }

    try {
      setError(null);
      const response = await getBots();
      setBots(response.bots);

      // Auto-select first bot if no bot is selected
      if (!currentBotId && response.bots.length > 0) {
        const newBotId = response.bots[0].id;
        setCurrentBotId(newBotId);
        localStorage.setItem(CURRENT_BOT_KEY, newBotId);
        setBotId(newBotId); // Sync with API client immediately
      }

      // Clear selection if selected bot no longer exists
      if (currentBotId && !response.bots.find(b => b.id === currentBotId)) {
        if (response.bots.length > 0) {
          const newBotId = response.bots[0].id;
          setCurrentBotId(newBotId);
          localStorage.setItem(CURRENT_BOT_KEY, newBotId);
          setBotId(newBotId); // Sync with API client immediately
        } else {
          setCurrentBotId(null);
          localStorage.removeItem(CURRENT_BOT_KEY);
          setBotId(null); // Sync with API client immediately
        }
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load bots');
    } finally {
      setIsLoading(false);
    }
  }, [currentBotId, isAuthenticated]);

  // Sync client.ts with localStorage on mount (in case client.ts loaded before localStorage was ready)
  useEffect(() => {
    const storedBotId = localStorage.getItem(CURRENT_BOT_KEY);
    if (storedBotId) {
      setBotId(storedBotId);
    }
  }, []);

  // Only fetch bots when authenticated (and auth check is complete)
  useEffect(() => {
    if (!authLoading && isAuthenticated) {
      refreshBots();
    } else if (!authLoading && !isAuthenticated) {
      // Clear bots and reset loading state when logged out
      setBots([]);
      setBotId(null);
      setIsLoading(false);
    }
  }, [authLoading, isAuthenticated, refreshBots]);

  const setCurrentBot = useCallback((botId: string | null) => {
    setCurrentBotId(botId);
    setBotId(botId); // Sync with API client immediately
    if (botId) {
      localStorage.setItem(CURRENT_BOT_KEY, botId);
    } else {
      localStorage.removeItem(CURRENT_BOT_KEY);
    }
  }, []);

  const currentBot = bots.find(b => b.id === currentBotId) || null;
  const hasBots = bots.length > 0;
  const isMultiBot = bots.length > 1;

  const value: BotContextValue = {
    bots,
    currentBot,
    setCurrentBot,
    refreshBots,
    isLoading,
    error,
    hasBots,
    isMultiBot,
  };

  return <BotContext.Provider value={value}>{children}</BotContext.Provider>;
}

export function useBot() {
  const context = useContext(BotContext);
  if (!context) {
    throw new Error('useBot must be used within a BotProvider');
  }
  return context;
}

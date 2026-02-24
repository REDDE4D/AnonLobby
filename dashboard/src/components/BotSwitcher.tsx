import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useBot } from '../context/BotContext';

const statusColors: Record<string, string> = {
  connected: 'bg-green-500',
  disconnected: 'bg-gray-400',
  error: 'bg-red-500',
  unknown: 'bg-yellow-500',
};

const statusLabels: Record<string, string> = {
  connected: 'Connected',
  disconnected: 'Disconnected',
  error: 'Error',
  unknown: 'Unknown',
};

export default function BotSwitcher() {
  const { bots, currentBot, setCurrentBot, isMultiBot, hasBots, isLoading } = useBot();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Don't show if no bots or only one bot
  if (isLoading || !hasBots) {
    return null;
  }

  // Show simple indicator for single bot
  if (!isMultiBot && currentBot) {
    return (
      <div className="px-4 py-3 mb-2">
        <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
          <span className={`w-2 h-2 rounded-full ${statusColors[currentBot.status]}`} />
          <span className="font-medium truncate">{currentBot.lobbyName || currentBot.name}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="relative px-3 mb-2" ref={dropdownRef}>
      {/* Trigger button */}
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl bg-gray-100 dark:bg-white/5 hover:bg-gray-200 dark:hover:bg-white/10 transition-colors"
      >
        <span className={`w-2.5 h-2.5 rounded-full ${currentBot ? statusColors[currentBot.status] : 'bg-gray-400'}`} />
        <div className="flex-1 text-left min-w-0">
          <p className="text-sm font-medium text-gray-900 dark:text-white truncate">
            {currentBot?.lobbyName || currentBot?.name || 'Select Bot'}
          </p>
          {currentBot?.telegramBotUsername && (
            <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
              @{currentBot.telegramBotUsername}
            </p>
          )}
        </div>
        <svg
          className={`w-4 h-4 text-gray-500 transition-transform ${isOpen ? 'rotate-180' : ''}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {/* Dropdown */}
      {isOpen && (
        <div className="absolute left-3 right-3 top-full mt-1 bg-white dark:bg-[#2c2c2e] rounded-xl shadow-xl border border-gray-200 dark:border-white/10 overflow-hidden z-50">
          <div className="max-h-64 overflow-y-auto">
            {bots.map((bot) => (
              <button
                key={bot.id}
                onClick={() => {
                  setCurrentBot(bot.id);
                  setIsOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-4 py-3 hover:bg-gray-50 dark:hover:bg-white/5 transition-colors ${
                  bot.id === currentBot?.id ? 'bg-blue-50 dark:bg-blue-500/10' : ''
                }`}
              >
                <span className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${statusColors[bot.status]}`} />
                <div className="flex-1 text-left min-w-0">
                  <p className="text-sm font-medium text-gray-900 dark:text-white truncate">
                    {bot.lobbyName || bot.name}
                  </p>
                  <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                    {bot.telegramBotUsername && (
                      <span className="truncate">@{bot.telegramBotUsername}</span>
                    )}
                    <span className="capitalize">{statusLabels[bot.status]}</span>
                  </div>
                </div>
                {bot.id === currentBot?.id && (
                  <svg className="w-4 h-4 text-blue-500 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                  </svg>
                )}
              </button>
            ))}
          </div>

          {/* Manage bots link */}
          <div className="border-t border-gray-200 dark:border-white/10">
            <button
              onClick={() => {
                setIsOpen(false);
                navigate('/bots');
              }}
              className="w-full flex items-center gap-2 px-4 py-3 text-sm text-blue-600 dark:text-blue-400 hover:bg-gray-50 dark:hover:bg-white/5 transition-colors"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
              </svg>
              Manage Bots
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

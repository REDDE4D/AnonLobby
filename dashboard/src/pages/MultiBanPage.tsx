import { useState, useMemo } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useBot } from '../context/BotContext';
import { multiBan, multiPreban } from '../api/crossBotApi';
import type { MultiBanResponse, MultiPrebanResponse } from '../api/crossBotApi';

type Mode = 'ban' | 'preban';

export default function MultiBanPage() {
  const { bots } = useBot();
  const connectedBots = useMemo(() => bots.filter(b => b.status === 'connected'), [bots]);

  const [mode, setMode] = useState<Mode>('ban');
  const [telegramId, setTelegramId] = useState('');
  const [reason, setReason] = useState('');
  const [duration, setDuration] = useState('');
  const [selectedBotIds, setSelectedBotIds] = useState<Set<string>>(
    () => new Set(connectedBots.map(b => b.id))
  );
  const [banResults, setBanResults] = useState<MultiBanResponse | null>(null);
  const [prebanResults, setPrebanResults] = useState<MultiPrebanResponse | null>(null);
  const [error, setError] = useState('');

  // Sync selected bots when connected bots list changes
  const allSelected = connectedBots.length > 0 && connectedBots.every(b => selectedBotIds.has(b.id));

  const toggleBot = (botId: string) => {
    setSelectedBotIds(prev => {
      const next = new Set(prev);
      if (next.has(botId)) {
        next.delete(botId);
      } else {
        next.add(botId);
      }
      return next;
    });
  };

  const toggleAll = () => {
    if (allSelected) {
      setSelectedBotIds(new Set());
    } else {
      setSelectedBotIds(new Set(connectedBots.map(b => b.id)));
    }
  };

  const banMutation = useMutation({
    mutationFn: multiBan,
    onSuccess: (data) => {
      setBanResults(data);
      setPrebanResults(null);
      setError('');
    },
    onError: (err: any) => {
      setError(err.response?.data?.error || 'Failed to execute multiban');
    },
  });

  const prebanMutation = useMutation({
    mutationFn: multiPreban,
    onSuccess: (data) => {
      setPrebanResults(data);
      setBanResults(null);
      setError('');
    },
    onError: (err: any) => {
      setError(err.response?.data?.error || 'Failed to execute multi-preban');
    },
  });

  const isPending = banMutation.isPending || prebanMutation.isPending;
  const results = banResults || prebanResults;
  const selectedCount = Array.from(selectedBotIds).filter(id => connectedBots.some(b => b.id === id)).length;

  const handleSubmit = () => {
    const tid = Number(telegramId);
    if (!tid || isNaN(tid)) {
      setError('Please enter a valid Telegram ID');
      return;
    }
    if (selectedCount === 0) {
      setError('Please select at least one bot');
      return;
    }
    if (mode === 'preban' && !reason.trim()) {
      setError('Reason is required for preban');
      return;
    }

    setError('');
    setBanResults(null);
    setPrebanResults(null);

    const botIds = Array.from(selectedBotIds).filter(id => connectedBots.some(b => b.id === id));

    if (mode === 'ban') {
      banMutation.mutate({
        telegramId: tid,
        reason: reason || undefined,
        durationHours: duration ? Number(duration) : undefined,
        botIds,
      });
    } else {
      prebanMutation.mutate({
        telegramId: tid,
        reason: reason.trim(),
        botIds,
      });
    }
  };

  const handleReset = () => {
    setBanResults(null);
    setPrebanResults(null);
    setError('');
    setTelegramId('');
    setReason('');
    setDuration('');
    setSelectedBotIds(new Set(connectedBots.map(b => b.id)));
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div>
        <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-gray-900 dark:text-white">
          Multiban
        </h1>
        <p className="text-[15px] text-gray-500 dark:text-gray-400 mt-1">
          Ban or preban a user across multiple bots simultaneously
        </p>
      </div>

      {/* Mode Toggle */}
      <div className="bg-gray-100 dark:bg-white/5 p-1 rounded-xl inline-flex gap-1">
        <button
          onClick={() => { setMode('ban'); setBanResults(null); setPrebanResults(null); setError(''); }}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-[14px] font-medium transition-all ${
            mode === 'ban'
              ? 'bg-white dark:bg-[#1c1c1e] shadow text-gray-900 dark:text-white'
              : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
          }`}
        >
          <span className={mode === 'ban' ? 'text-red-600 dark:text-red-400' : ''}>
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
            </svg>
          </span>
          Ban
        </button>
        <button
          onClick={() => { setMode('preban'); setBanResults(null); setPrebanResults(null); setError(''); }}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-[14px] font-medium transition-all ${
            mode === 'preban'
              ? 'bg-white dark:bg-[#1c1c1e] shadow text-gray-900 dark:text-white'
              : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
          }`}
        >
          <span className={mode === 'preban' ? 'text-amber-600 dark:text-amber-400' : ''}>
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
            </svg>
          </span>
          Preban
        </button>
      </div>

      {/* Form */}
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6 space-y-5">
        {error && (
          <div className="px-4 py-3 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 rounded-xl text-[14px] text-red-700 dark:text-red-400">
            {error}
          </div>
        )}

        {/* Telegram ID */}
        <div>
          <label className="block text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-2">
            Telegram ID
          </label>
          <input
            type="number"
            value={telegramId}
            onChange={(e) => setTelegramId(e.target.value)}
            className="w-full px-4 py-3 border border-black/[0.04] dark:border-white/[0.08] rounded-xl bg-gray-50 dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            placeholder="123456789"
            disabled={isPending}
          />
          <p className="mt-1.5 text-[12px] text-gray-400 dark:text-gray-500">
            Only Telegram ID is supported for cross-bot operations
          </p>
        </div>

        {/* Reason */}
        <div>
          <label className="block text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-2">
            Reason {mode === 'preban' && <span className="text-red-500">*</span>}
          </label>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className={`w-full px-4 py-3 border border-black/[0.04] dark:border-white/[0.08] rounded-xl bg-gray-50 dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 ${
              mode === 'ban' ? 'focus:ring-red-500/40' : 'focus:ring-amber-500/40'
            }`}
            rows={2}
            placeholder={mode === 'ban' ? 'Ban reason (optional)' : 'Preban reason (required)'}
            disabled={isPending}
          />
        </div>

        {/* Duration (ban mode only) */}
        {mode === 'ban' && (
          <div>
            <label className="block text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-2">
              Duration (hours, 0 or empty = permanent)
            </label>
            <input
              type="number"
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              className="w-full px-4 py-3 border border-black/[0.04] dark:border-white/[0.08] rounded-xl bg-gray-50 dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-red-500/40"
              placeholder="0"
              min="0"
              disabled={isPending}
            />
          </div>
        )}

        {/* Bot Selector */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="text-[13px] font-medium text-gray-500 dark:text-gray-400">
              Target Bots
            </label>
            <button
              onClick={toggleAll}
              disabled={isPending || connectedBots.length === 0}
              className="text-[12px] font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 disabled:opacity-50 transition-colors"
            >
              {allSelected ? 'Deselect All' : 'Select All'}
            </button>
          </div>
          {connectedBots.length === 0 ? (
            <div className="px-4 py-6 text-center text-[14px] text-gray-400 dark:text-gray-500 bg-gray-50 dark:bg-white/5 rounded-xl border border-black/[0.04] dark:border-white/[0.08]">
              No connected bots available
            </div>
          ) : (
            <div className="space-y-1.5">
              {connectedBots.map((bot) => (
                <label
                  key={bot.id}
                  className={`flex items-center gap-3 px-4 py-3 rounded-xl border cursor-pointer transition-colors ${
                    selectedBotIds.has(bot.id)
                      ? 'bg-blue-50 dark:bg-blue-500/10 border-blue-200 dark:border-blue-500/20'
                      : 'bg-gray-50 dark:bg-white/5 border-black/[0.04] dark:border-white/[0.08] hover:bg-gray-100 dark:hover:bg-white/10'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={selectedBotIds.has(bot.id)}
                    onChange={() => toggleBot(bot.id)}
                    disabled={isPending}
                    className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500/40"
                  />
                  <span className="w-2 h-2 rounded-full bg-green-500 flex-shrink-0" />
                  <span className="text-[14px] font-medium text-gray-900 dark:text-white truncate">
                    {bot.lobbyName || bot.name}
                  </span>
                  {bot.lobbyName && bot.name !== bot.lobbyName && (
                    <span className="text-[12px] text-gray-400 dark:text-gray-500 truncate">
                      ({bot.name})
                    </span>
                  )}
                </label>
              ))}
            </div>
          )}
        </div>

        {/* Submit */}
        <div className="flex items-center justify-between pt-2">
          <p className="text-[13px] text-gray-400 dark:text-gray-500">
            {selectedCount} bot{selectedCount !== 1 ? 's' : ''} selected
          </p>
          <button
            onClick={handleSubmit}
            disabled={isPending || selectedCount === 0 || !telegramId}
            className={`px-6 py-2.5 text-[14px] font-medium text-white rounded-xl disabled:opacity-50 transition-colors ${
              mode === 'ban'
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-amber-600 hover:bg-amber-700'
            }`}
          >
            {isPending
              ? (mode === 'ban' ? 'Banning...' : 'Prebanning...')
              : (mode === 'ban'
                  ? `Ban Across ${selectedCount} Bot${selectedCount !== 1 ? 's' : ''}`
                  : `Preban Across ${selectedCount} Bot${selectedCount !== 1 ? 's' : ''}`
                )
            }
          </button>
        </div>
      </div>

      {/* Results */}
      {results && (
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm overflow-hidden">
          {/* Summary Bar */}
          <div className="px-6 py-4 border-b border-black/[0.04] dark:border-white/[0.08] flex items-center justify-between">
            <div className="flex items-center gap-3">
              <h3 className="text-[15px] font-semibold text-gray-900 dark:text-white">
                Results
              </h3>
              <span className={`px-2.5 py-1 text-[12px] font-medium rounded-full ${
                results.summary.failed === 0
                  ? 'bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400'
                  : results.summary.succeeded === 0
                    ? 'bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-400'
                    : 'bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-400'
              }`}>
                {results.summary.succeeded}/{results.summary.total} succeeded
              </span>
            </div>
            <button
              onClick={handleReset}
              className="text-[13px] font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 transition-colors"
            >
              Reset
            </button>
          </div>

          {/* Per-Bot Results */}
          <div className="divide-y divide-black/[0.04] dark:divide-white/[0.08]">
            {results.results.map((result) => (
              <div key={result.botId} className="px-6 py-3.5 flex items-center gap-3">
                {result.success ? (
                  <span className="w-6 h-6 rounded-full bg-green-100 dark:bg-green-500/20 flex items-center justify-center flex-shrink-0">
                    <svg className="w-3.5 h-3.5 text-green-600 dark:text-green-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                    </svg>
                  </span>
                ) : (
                  <span className="w-6 h-6 rounded-full bg-red-100 dark:bg-red-500/20 flex items-center justify-center flex-shrink-0">
                    <svg className="w-3.5 h-3.5 text-red-600 dark:text-red-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </span>
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-[14px] font-medium text-gray-900 dark:text-white truncate">
                    {result.lobbyName || result.botName}
                  </p>
                  {result.success ? (
                    <p className={`text-[12px] ${result.note ? 'text-gray-500 dark:text-gray-400' : 'text-green-600 dark:text-green-400'}`}>
                      {result.note
                        ? result.note
                        : 'user' in result && result.user
                          ? `Banned ${result.user.alias}` + (result.user.username ? ` (@${result.user.username})` : '')
                          : 'alias' in result && result.alias
                            ? `Prebanned as ${result.alias}`
                            : 'Success'
                      }
                    </p>
                  ) : (
                    <p className="text-[12px] text-red-600 dark:text-red-400 truncate">
                      {result.error || 'Failed'}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

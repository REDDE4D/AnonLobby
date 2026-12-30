// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState, useRef, useCallback, useMemo } from 'react';
import { useBot } from '../context/BotContext';
import { sendBulkAnnouncement } from '../api/crossBotApi';
import type { BulkAnnouncementResult, BulkAnnouncementEvent } from '../api/crossBotApi';
import EmojiInserter from '../components/EmojiInserter';
import { sanitizeHtml } from '../utils/sanitize';
import { PageHeader } from '../components/ui';

const FORMATTING_HINTS = [
 { tag: '<b>bold</b>', label: 'Bold' },
 { tag: '<i>italic</i>', label: 'Italic' },
 { tag: '<u>underline</u>', label: 'Underline' },
 { tag: '<s>strikethrough</s>', label: 'Strike' },
 { tag: '<code>monospace</code>', label: 'Code' },
];

const STATUS_CONFIG: Record<string, { icon: 'pending' | 'sending' | 'success' | 'failed'; color: string; bgColor: string; label: string }> = {
 pending: { icon: 'pending', color: 'text-[var(--color-text-tertiary)]', bgColor: 'bg-[var(--color-surface-tertiary)]', label: 'Pending' },
 sending: { icon: 'sending', color: 'text-blue-400', bgColor: 'bg-blue-500/15', label: 'Sending' },
 success: { icon: 'success', color: 'text-green-400', bgColor: 'bg-green-500/15', label: 'Sent' },
 failed: { icon: 'failed', color: 'text-red-400', bgColor: 'bg-red-500/15', label: 'Failed' },
};

function StatusIcon({ status }: { status: string }) {
 if (status === 'sending') {
  return (
   <span className="w-6 h-6 rounded-full bg-blue-500/15 flex items-center justify-center flex-shrink-0">
    <div className="animate-spin rounded-full h-3.5 w-3.5 border-b-2 border-blue-400" />
   </span>
  );
 }
 if (status === 'success') {
  return (
   <span className="w-6 h-6 rounded-full bg-green-500/15 flex items-center justify-center flex-shrink-0">
    <svg className="w-3.5 h-3.5 text-green-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
     <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
    </svg>
   </span>
  );
 }
 if (status === 'failed') {
  return (
   <span className="w-6 h-6 rounded-full bg-red-500/15 flex items-center justify-center flex-shrink-0">
    <svg className="w-3.5 h-3.5 text-red-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
     <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
    </svg>
   </span>
  );
 }
 // pending
 return (
  <span className="w-6 h-6 rounded-full bg-[var(--color-surface-tertiary)] flex items-center justify-center flex-shrink-0">
   <span className="w-2 h-2 rounded-full bg-[var(--color-text-tertiary)]" />
  </span>
 );
}

export default function BulkAnnouncementsPage() {
 const { bots } = useBot();
 const connectedBots = useMemo(() => bots.filter(b => b.status === 'connected'), [bots]);

 const [message, setMessage] = useState('');
 const [selectedBotIds, setSelectedBotIds] = useState<Set<string>>(
  () => new Set(connectedBots.map(b => b.id))
 );
 const [showConfirm, setShowConfirm] = useState(false);
 const [isSending, setIsSending] = useState(false);
 const [error, setError] = useState('');
 const [results, setResults] = useState<BulkAnnouncementResult[] | null>(null);
 const [summary, setSummary] = useState<{ total: number; succeeded: number; failed: number } | null>(null);

 const textareaRef = useRef<HTMLTextAreaElement>(null);
 const pendingCursorRef = useRef<number | null>(null);

 const allSelected = connectedBots.length > 0 && connectedBots.every(b => selectedBotIds.has(b.id));
 const selectedCount = Array.from(selectedBotIds).filter(id => connectedBots.some(b => b.id === id)).length;

 const toggleBot = (botId: string) => {
  setSelectedBotIds(prev => {
   const next = new Set(prev);
   if (next.has(botId)) next.delete(botId);
   else next.add(botId);
   return next;
  });
 };

 const toggleAll = () => {
  if (allSelected) setSelectedBotIds(new Set());
  else setSelectedBotIds(new Set(connectedBots.map(b => b.id)));
 };

 const insertAtCursor = useCallback((text: string, cursorPos: number) => {
  setMessage(prev => {
   const before = prev.substring(0, cursorPos);
   const after = prev.substring(cursorPos);
   return before + text + after;
  });
  pendingCursorRef.current = cursorPos + text.length;
  requestAnimationFrame(() => {
   const textarea = textareaRef.current;
   if (textarea && pendingCursorRef.current !== null) {
    textarea.selectionStart = pendingCursorRef.current;
    textarea.selectionEnd = pendingCursorRef.current;
    textarea.focus();
    pendingCursorRef.current = null;
   }
  });
 }, []);

 const handleFormatInsert = (tag: string) => {
  const textarea = textareaRef.current;
  const cursorPos = textarea?.selectionStart ?? message.length;
  insertAtCursor(tag, cursorPos);
 };

 const handleSend = async () => {
  if (!message.trim() || selectedCount === 0) return;

  setShowConfirm(false);
  setIsSending(true);
  setError('');
  setResults(null);
  setSummary(null);

  const botIds = Array.from(selectedBotIds).filter(id => connectedBots.some(b => b.id === id));

  try {
   await sendBulkAnnouncement(message.trim(), botIds, (event: BulkAnnouncementEvent) => {
    if (event.type === 'init') {
     setResults([...event.results]);
    } else if (event.type === 'update') {
     setResults(prev => {
      if (!prev) return prev;
      const next = [...prev];
      next[event.index] = event.result;
      return next;
     });
    } else if (event.type === 'complete') {
     setResults([...event.results]);
     setSummary(event.summary);
    } else if (event.type === 'error') {
     setError(event.message);
    }
   });
  } catch (err: any) {
   setError(err.message || 'Failed to send announcements');
  } finally {
   setIsSending(false);
  }
 };

 const handleReset = () => {
  setResults(null);
  setSummary(null);
  setError('');
  setMessage('');
  setSelectedBotIds(new Set(connectedBots.map(b => b.id)));
 };

 const canSubmit = message.trim().length > 0 && selectedCount > 0 && !isSending;

 return (
  <div className="space-y-6">
   <PageHeader
    title="Bulk Announcements"
    description="Send an announcement to all members across multiple lobbies"
    accentColor="var(--color-section-content)"
   />

   {/* Composer */}
   <div className="glass-panel rounded-2xl p-6">
    <h2 className="text-[17px] font-semibold mb-4 text-[var(--color-text-primary)]">Compose Announcement</h2>

    {/* Formatting hints + emoji */}
    <div className="flex flex-wrap gap-2 mb-3">
     {FORMATTING_HINTS.map(hint => (
      <button
       key={hint.label}
       type="button"
       onClick={() => handleFormatInsert(hint.tag)}
       disabled={isSending}
       className="px-2.5 py-1 text-[12px] font-mono text-[var(--color-text-secondary)] bg-[var(--color-surface-tertiary)] rounded-lg hover:bg-[var(--color-surface-tertiary)] transition-colors disabled:opacity-50"
      >
       {hint.label}
      </button>
     ))}
     <EmojiInserter textareaRef={textareaRef} onInsert={insertAtCursor} />
    </div>

    {/* Message input */}
    <textarea
     ref={textareaRef}
     value={message}
     onChange={e => setMessage(e.target.value)}
     placeholder="Type your announcement here... (Telegram HTML formatting supported)"
     rows={6}
     maxLength={4000}
     disabled={isSending}
     className="w-full px-4 py-3 border border-white/[0.08] rounded-xl bg-[var(--color-surface-tertiary)] text-[15px] text-[var(--color-text-primary)] focus:outline-none focus:ring-2 focus:ring-indigo-500/40 resize-none font-mono disabled:opacity-50"
    />

    <div className="flex items-center justify-between mt-2">
     <span className="text-[13px] text-[var(--color-text-tertiary)]">
      {message.length} / 4000 characters
     </span>
    </div>
   </div>

   {/* Preview */}
   {message.trim().length > 0 && (
    <div className="glass-panel rounded-2xl p-6">
     <h2 className="text-[17px] font-semibold mb-4 text-[var(--color-text-primary)]">Preview</h2>
     <div className="p-4 bg-white/[0.02] rounded-xl">
      <div
       className="text-[14px] text-[var(--color-text-primary)] whitespace-pre-wrap leading-relaxed [&_b]:font-bold [&_i]:italic [&_u]:underline [&_s]:line-through [&_code]:font-mono [&_code]:bg-[var(--color-surface-tertiary)] [&_code]:px-1 [&_code]:rounded"
       dangerouslySetInnerHTML={{ __html: sanitizeHtml(message) }}
      />
     </div>
     <p className="text-[12px] text-[var(--color-text-tertiary)] mt-2 italic">
      Note: This is an approximate preview. Telegram may render some formatting differently.
     </p>
    </div>
   )}

   {/* Bot Selector */}
   <div className="glass-panel rounded-2xl p-6">
    <div className="flex items-center justify-between mb-4">
     <h2 className="text-[17px] font-semibold text-[var(--color-text-primary)]">Target Lobbies</h2>
     <button
      onClick={toggleAll}
      disabled={isSending || connectedBots.length === 0}
      className="text-[12px] font-medium text-blue-400 hover:text-blue-700 hover:text-blue-400 disabled:opacity-50 transition-colors"
     >
      {allSelected ? 'Deselect All' : 'Select All'}
     </button>
    </div>

    {connectedBots.length === 0 ? (
     <div className="px-4 py-6 text-center text-[14px] text-[var(--color-text-tertiary)] bg-white/[0.02] rounded-xl border border-[var(--color-border-default)]">
      No connected bots available
     </div>
    ) : (
     <div className="space-y-1.5">
      {connectedBots.map(bot => (
       <label
        key={bot.id}
        className={`flex items-center gap-3 px-4 py-3 rounded-xl border cursor-pointer transition-colors ${
         selectedBotIds.has(bot.id)
          ? 'bg-blue-500/10 border-blue-500/20'
          : 'bg-[var(--color-surface-secondary)] border-[var(--color-border-default)] hover:bg-[var(--color-surface-tertiary)]'
        }`}
       >
        <input
         type="checkbox"
         checked={selectedBotIds.has(bot.id)}
         onChange={() => toggleBot(bot.id)}
         disabled={isSending}
         className="w-4 h-4 rounded border-[var(--color-border-strong)] text-blue-600 focus:ring-indigo-500/40"
        />
        <span className="w-2 h-2 rounded-full bg-green-500 flex-shrink-0" />
        <span className="text-[14px] font-medium text-[var(--color-text-primary)] truncate">
         {bot.lobbyName || bot.name}
        </span>
        {bot.lobbyName && bot.name !== bot.lobbyName && (
         <span className="text-[12px] text-[var(--color-text-tertiary)] truncate">
          ({bot.name})
         </span>
        )}
       </label>
      ))}
     </div>
    )}

    {/* Submit */}
    <div className="flex items-center justify-between pt-5 mt-5 border-t border-[var(--color-border-default)]">
     <p className="text-[13px] text-[var(--color-text-tertiary)]">
      {selectedCount} lobb{selectedCount !== 1 ? 'ies' : 'y'} selected
     </p>
     <button
      onClick={() => setShowConfirm(true)}
      disabled={!canSubmit}
      className="flex items-center gap-2 px-6 py-2.5 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition-colors text-[14px] font-medium disabled:opacity-50 disabled:cursor-not-allowed"
     >
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
       <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z" />
      </svg>
      Send to {selectedCount} Lobb{selectedCount !== 1 ? 'ies' : 'y'}
     </button>
    </div>
   </div>

   {/* Error */}
   {error && (
    <div className="px-4 py-3 bg-red-500/10 border border-red-200 border-red-500/20 rounded-xl text-[14px] text-red-400">
     {error}
    </div>
   )}

   {/* Per-Bot Status Tracker */}
   {results && (
    <div className="glass-panel rounded-2xl overflow-hidden">
     {/* Summary Bar */}
     <div className="px-6 py-4 border-b border-[var(--color-border-default)] flex items-center justify-between">
      <div className="flex items-center gap-3">
       <h3 className="text-[15px] font-semibold text-[var(--color-text-primary)]">
        Delivery Status
       </h3>
       {summary && (
        <span className={`px-2.5 py-1 text-[12px] font-medium rounded-full ${
         summary.failed === 0
          ? 'bg-green-500/15 text-green-400'
          : summary.succeeded === 0
          ? 'bg-red-500/15 text-red-400'
          : 'bg-amber-500/15 text-amber-400'
        }`}>
         {summary.succeeded}/{summary.total} delivered
        </span>
       )}
       {isSending && !summary && (
        <span className="px-2.5 py-1 text-[12px] font-medium rounded-full bg-blue-500/15 text-blue-400">
         Sending...
        </span>
       )}
      </div>
      {summary && (
       <button
        onClick={handleReset}
        className="text-[13px] font-medium text-blue-400 hover:text-blue-700 hover:text-blue-400 transition-colors"
       >
        New Announcement
       </button>
      )}
     </div>

     {/* Per-Bot Results */}
     <div className="divide-y divide-black/[0.04] divide-white/[0.08]">
      {results.map((result, idx) => {
       const config = STATUS_CONFIG[result.status];
       return (
        <div key={result.botId || idx} className="px-6 py-3.5 flex items-center gap-3">
         <StatusIcon status={result.status} />
         <div className="flex-1 min-w-0">
          <p className="text-[14px] font-medium text-[var(--color-text-primary)] truncate">
           {result.lobbyName || result.botName}
          </p>
          <p className={`text-[12px] ${config.color}`}>
           {result.status === 'success' && result.jobId
            ? `Queued (Job: ${result.jobId.slice(0, 8)}...)`
            : result.status === 'failed' && result.error
            ? result.error
            : config.label
           }
          </p>
         </div>
         <span className={`px-2.5 py-1 text-[11px] font-medium rounded-full ${config.bgColor} ${config.color}`}>
          {config.label}
         </span>
        </div>
       );
      })}
     </div>
    </div>
   )}

   {/* Confirmation Modal */}
   {showConfirm && (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
     <div className="glass-panel rounded-2xl shadow-2xl max-w-md w-full mx-4 p-4 md:p-6">
      <div className="flex items-center gap-3 mb-4">
       <div className="w-10 h-10 bg-orange-500/15 rounded-xl flex items-center justify-center">
        <svg className="w-5 h-5 text-orange-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
         <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
        </svg>
       </div>
       <h3 className="text-[20px] font-semibold text-[var(--color-text-primary)]">
        Confirm Bulk Send
       </h3>
      </div>
      <p className="text-[15px] text-[var(--color-text-secondary)] mb-2">
       This will send your announcement to <strong>all active members</strong> in <strong>{selectedCount} lobb{selectedCount !== 1 ? 'ies' : 'y'}</strong>:
      </p>
      <ul className="mb-4 space-y-1">
       {connectedBots
        .filter(b => selectedBotIds.has(b.id))
        .map(b => (
         <li key={b.id} className="text-[13px] text-[var(--color-text-secondary)] flex items-center gap-2">
          <span className="w-1.5 h-1.5 rounded-full bg-green-500 flex-shrink-0" />
          {b.lobbyName || b.name}
         </li>
        ))}
      </ul>
      <div className="p-3 bg-white/[0.02] rounded-xl mb-5 max-h-32 overflow-y-auto">
       <p className="text-[13px] text-[var(--color-text-primary)] whitespace-pre-wrap">
        {message.replace(/<[^>]+>/g, '').substring(0, 200)}
        {message.length > 200 ? '...' : ''}
       </p>
      </div>
      <div className="flex gap-3 justify-end">
       <button
        onClick={() => setShowConfirm(false)}
        className="px-5 py-2.5 text-[15px] font-medium text-[var(--color-text-secondary)] hover:bg-black/5 rounded-xl transition-colors"
       >
        Cancel
       </button>
       <button
        onClick={handleSend}
        className="px-5 py-2.5 text-[15px] font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-colors"
       >
        Send to All
       </button>
      </div>
     </div>
    </div>
   )}
  </div>
 );
}

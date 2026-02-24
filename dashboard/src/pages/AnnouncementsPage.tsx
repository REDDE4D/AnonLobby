import { useState, useRef, useCallback } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { sendAnnouncement, scheduleAnnouncement, getScheduledAnnouncements, cancelScheduledAnnouncement } from '../api/client';
import type { ScheduledAnnouncement } from '../api/client';
import EmojiInserter from '../components/EmojiInserter';

const FORMATTING_HINTS = [
  { tag: '<b>bold</b>', label: 'Bold' },
  { tag: '<i>italic</i>', label: 'Italic' },
  { tag: '<u>underline</u>', label: 'Underline' },
  { tag: '<s>strikethrough</s>', label: 'Strike' },
  { tag: '<code>monospace</code>', label: 'Code' },
];

export default function AnnouncementsPage() {
  const [message, setMessage] = useState('');
  const [showConfirm, setShowConfirm] = useState(false);
  const [mode, setMode] = useState<'now' | 'schedule'>('now');
  const [scheduledAt, setScheduledAt] = useState('');
  const [sentHistory, setSentHistory] = useState<
    { message: string; jobId: string; sentAt: Date }[]
  >([]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pendingCursorRef = useRef<number | null>(null);
  const queryClient = useQueryClient();

  // Scheduled announcements query
  const scheduledQuery = useQuery({
    queryKey: ['scheduled-announcements'],
    queryFn: () => getScheduledAnnouncements(),
    refetchInterval: 30000,
  });

  const sendMutation = useMutation({
    mutationFn: sendAnnouncement,
    onSuccess: (data) => {
      setSentHistory((prev) => [
        { message, jobId: data.jobId, sentAt: new Date() },
        ...prev,
      ]);
      setMessage('');
      setShowConfirm(false);
    },
  });

  const scheduleMutation = useMutation({
    mutationFn: ({ msg, date }: { msg: string; date: string }) =>
      scheduleAnnouncement(msg, date),
    onSuccess: () => {
      setMessage('');
      setScheduledAt('');
      setShowConfirm(false);
      queryClient.invalidateQueries({ queryKey: ['scheduled-announcements'] });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: cancelScheduledAnnouncement,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['scheduled-announcements'] });
    },
  });

  const activeMutation = mode === 'now' ? sendMutation : scheduleMutation;

  const handleSend = () => {
    if (message.trim().length === 0) return;
    if (mode === 'now') {
      sendMutation.mutate(message.trim());
    } else {
      if (!scheduledAt) return;
      const isoDate = new Date(scheduledAt).toISOString();
      scheduleMutation.mutate({ msg: message.trim(), date: isoDate });
    }
  };

  // Insert text at cursor position in textarea
  const insertAtCursor = useCallback((text: string, cursorPos: number) => {
    setMessage((prev) => {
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

  // Min datetime for the scheduler (current time, formatted for datetime-local)
  const getMinDatetime = () => {
    const now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    return now.toISOString().slice(0, 16);
  };

  const pendingAnnouncements = scheduledQuery.data?.announcements?.filter(
    (a: ScheduledAnnouncement) => a.status === 'pending'
  ) ?? [];

  const pastAnnouncements = scheduledQuery.data?.announcements?.filter(
    (a: ScheduledAnnouncement) => a.status !== 'pending'
  ) ?? [];

  const canSubmit = mode === 'now'
    ? message.trim().length > 0 && !sendMutation.isPending
    : message.trim().length > 0 && scheduledAt.length > 0 && !scheduleMutation.isPending;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-gray-900 dark:text-white">Announcements</h1>
        <p className="text-[15px] text-gray-500 dark:text-gray-400 mt-1">
          Send a message to all active lobby members
        </p>
      </div>

      {/* Composer */}
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
        <h2 className="text-[17px] font-semibold mb-4 text-gray-900 dark:text-white">Compose Announcement</h2>

        {/* Formatting hints + emoji */}
        <div className="flex flex-wrap gap-2 mb-3">
          {FORMATTING_HINTS.map((hint) => (
            <button
              key={hint.label}
              type="button"
              onClick={() => handleFormatInsert(hint.tag)}
              className="px-2.5 py-1 text-[12px] font-mono text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-white/[0.06] rounded-lg hover:bg-gray-200 dark:hover:bg-white/[0.1] transition-colors"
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
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Type your announcement here... (Telegram HTML formatting supported)"
          rows={6}
          maxLength={4000}
          className="w-full px-4 py-3 border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] text-[15px] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40 resize-none font-mono"
        />

        {/* Mode toggle */}
        <div className="flex items-center gap-2 mt-3 mb-3">
          <button
            type="button"
            onClick={() => setMode('now')}
            className={`px-3 py-1.5 text-[13px] font-medium rounded-lg transition-colors ${
              mode === 'now'
                ? 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-400'
                : 'text-gray-500 dark:text-gray-400 hover:bg-black/5 dark:hover:bg-white/10'
            }`}
          >
            Send Now
          </button>
          <button
            type="button"
            onClick={() => setMode('schedule')}
            className={`px-3 py-1.5 text-[13px] font-medium rounded-lg transition-colors ${
              mode === 'schedule'
                ? 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-400'
                : 'text-gray-500 dark:text-gray-400 hover:bg-black/5 dark:hover:bg-white/10'
            }`}
          >
            Schedule for Later
          </button>
        </div>

        {/* Datetime picker (schedule mode) */}
        {mode === 'schedule' && (
          <div className="mb-3">
            <label className="block text-[13px] font-medium text-gray-600 dark:text-gray-400 mb-1.5">
              Scheduled Date & Time
            </label>
            <input
              type="datetime-local"
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
              min={getMinDatetime()}
              className="w-full max-w-xs px-4 py-2.5 border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] text-[15px] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
            />
            <p className="text-[12px] text-gray-400 dark:text-gray-500 mt-1">
              Time is in your local timezone
            </p>
          </div>
        )}

        <div className="flex items-center justify-between">
          <span className="text-[13px] text-gray-400 dark:text-gray-500">
            {message.length} / 4000 characters
          </span>
          <button
            onClick={() => setShowConfirm(true)}
            disabled={!canSubmit}
            className="flex items-center gap-2 px-5 py-2.5 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition-colors text-[14px] font-medium disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {mode === 'now' ? (
              <>
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z" />
                </svg>
                Send Announcement
              </>
            ) : (
              <>
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
                Schedule Announcement
              </>
            )}
          </button>
        </div>

        {(sendMutation.isError || scheduleMutation.isError) && (
          <div className="mt-3 p-3 bg-red-50 dark:bg-red-500/10 rounded-xl">
            <p className="text-[13px] text-red-600 dark:text-red-400">
              {(activeMutation.error as any)?.response?.data?.error || 'Failed to process announcement'}
            </p>
          </div>
        )}
      </div>

      {/* Preview */}
      {message.trim().length > 0 && (
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <h2 className="text-[17px] font-semibold mb-4 text-gray-900 dark:text-white">Preview</h2>
          <div className="p-4 bg-gray-50 dark:bg-white/[0.04] rounded-xl">
            <div
              className="text-[14px] text-gray-800 dark:text-gray-200 whitespace-pre-wrap leading-relaxed [&_b]:font-bold [&_i]:italic [&_u]:underline [&_s]:line-through [&_code]:font-mono [&_code]:bg-gray-200 [&_code]:dark:bg-white/10 [&_code]:px-1 [&_code]:rounded"
              dangerouslySetInnerHTML={{ __html: message }}
            />
          </div>
          <p className="text-[12px] text-gray-400 dark:text-gray-500 mt-2 italic">
            Note: This is an approximate preview. Telegram may render some formatting differently.
          </p>
        </div>
      )}

      {/* Scheduled Announcements */}
      {(pendingAnnouncements.length > 0 || pastAnnouncements.length > 0) && (
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <h2 className="text-[17px] font-semibold mb-4 text-gray-900 dark:text-white">
            Scheduled Announcements
          </h2>

          {/* Pending */}
          {pendingAnnouncements.length > 0 && (
            <div className="space-y-3 mb-4">
              {pendingAnnouncements.map((ann: ScheduledAnnouncement) => (
                <div key={ann.id} className="p-4 bg-gray-50 dark:bg-white/[0.04] rounded-xl">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-400">
                        Pending
                      </span>
                      <span className="text-[12px] text-gray-500 dark:text-gray-400">
                        Scheduled for {new Date(ann.scheduledAt).toLocaleString()}
                      </span>
                    </div>
                    <button
                      onClick={() => cancelMutation.mutate(ann.id)}
                      disabled={cancelMutation.isPending}
                      className="px-3 py-1 text-[12px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 rounded-lg transition-colors disabled:opacity-50"
                    >
                      Cancel
                    </button>
                  </div>
                  <p className="text-[14px] text-gray-700 dark:text-gray-300 whitespace-pre-wrap line-clamp-3">
                    {ann.message.replace(/<[^>]+>/g, '')}
                  </p>
                  {ann.createdByAlias && (
                    <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-1">
                      by {ann.createdByAlias}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Past (sent/canceled/failed) */}
          {pastAnnouncements.length > 0 && (
            <div className="space-y-3">
              <p className="text-[13px] font-medium text-gray-500 dark:text-gray-400">History</p>
              {pastAnnouncements.map((ann: ScheduledAnnouncement) => (
                <div key={ann.id} className="p-4 bg-gray-50 dark:bg-white/[0.04] rounded-xl opacity-70">
                  <div className="flex items-center gap-2 mb-2">
                    <span className={`px-2 py-0.5 text-[11px] font-medium rounded-md ${
                      ann.status === 'sent'
                        ? 'bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400'
                        : ann.status === 'canceled'
                        ? 'bg-gray-200 dark:bg-white/10 text-gray-600 dark:text-gray-400'
                        : 'bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-400'
                    }`}>
                      {ann.status === 'sent' ? 'Sent' : ann.status === 'canceled' ? 'Canceled' : 'Failed'}
                    </span>
                    <span className="text-[12px] text-gray-400 dark:text-gray-500">
                      {ann.status === 'sent' && ann.sentAt
                        ? `Sent at ${new Date(ann.sentAt).toLocaleString()}`
                        : ann.status === 'canceled' && ann.canceledAt
                        ? `Canceled at ${new Date(ann.canceledAt).toLocaleString()}`
                        : `Was scheduled for ${new Date(ann.scheduledAt).toLocaleString()}`}
                    </span>
                  </div>
                  <p className="text-[14px] text-gray-700 dark:text-gray-300 whitespace-pre-wrap line-clamp-2">
                    {ann.message.replace(/<[^>]+>/g, '')}
                  </p>
                  {ann.status === 'failed' && ann.errorMessage && (
                    <p className="text-[11px] text-red-500 mt-1">{ann.errorMessage}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Sent history (session-only) */}
      {sentHistory.length > 0 && (
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <h2 className="text-[17px] font-semibold mb-4 text-gray-900 dark:text-white">
            Sent This Session ({sentHistory.length})
          </h2>
          <div className="space-y-3">
            {sentHistory.map((item, idx) => (
              <div key={idx} className="p-4 bg-gray-50 dark:bg-white/[0.04] rounded-xl">
                <div className="flex items-center gap-2 mb-2">
                  <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400">
                    Sent
                  </span>
                  <span className="text-[12px] text-gray-400 dark:text-gray-500">
                    {item.sentAt.toLocaleString()}
                  </span>
                  <span className="text-[12px] text-gray-400 dark:text-gray-500 font-mono">
                    Job: {item.jobId}
                  </span>
                </div>
                <p className="text-[14px] text-gray-700 dark:text-gray-300 whitespace-pre-wrap line-clamp-3">
                  {item.message.replace(/<[^>]+>/g, '')}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Confirmation modal */}
      {showConfirm && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-2xl max-w-md w-full mx-4 p-4 md:p-6">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 bg-orange-100 dark:bg-orange-500/20 rounded-xl flex items-center justify-center">
                <svg className="w-5 h-5 text-orange-600 dark:text-orange-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
              </div>
              <h3 className="text-[20px] font-semibold text-gray-900 dark:text-white">
                {mode === 'now' ? 'Confirm Send' : 'Confirm Schedule'}
              </h3>
            </div>
            <p className="text-[15px] text-gray-600 dark:text-gray-400 mb-4">
              {mode === 'now' ? (
                <>This will send your announcement to <strong>all active lobby members</strong>. This action cannot be undone.</>
              ) : (
                <>This will schedule your announcement for <strong>{new Date(scheduledAt).toLocaleString()}</strong>. You can cancel it before it&apos;s sent.</>
              )}
            </p>
            <div className="p-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl mb-5 max-h-32 overflow-y-auto">
              <p className="text-[13px] text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                {message.replace(/<[^>]+>/g, '').substring(0, 200)}
                {message.length > 200 ? '...' : ''}
              </p>
            </div>
            <div className="flex gap-3 justify-end">
              <button
                onClick={() => setShowConfirm(false)}
                disabled={activeMutation.isPending}
                className="px-5 py-2.5 text-[15px] font-medium text-gray-600 dark:text-gray-300 hover:bg-black/5 dark:hover:bg-white/10 rounded-xl transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleSend}
                disabled={activeMutation.isPending}
                className="px-5 py-2.5 text-[15px] font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-colors disabled:opacity-50"
              >
                {activeMutation.isPending
                  ? (mode === 'now' ? 'Sending...' : 'Scheduling...')
                  : (mode === 'now' ? 'Send to All' : 'Schedule')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

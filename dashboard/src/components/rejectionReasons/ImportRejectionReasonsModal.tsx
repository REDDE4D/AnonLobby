// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { copyRejectionReasonsToBot } from '../../api/client';

export function ImportRejectionReasonsModal({
 currentBotId,
 currentBotName,
 otherBots,
 onClose,
}: {
 currentBotId: string;
 currentBotName: string;
 otherBots: { id: string; name: string; lobbyName?: string; status: string }[];
 onClose: () => void;
}) {
 const [sourceBotId, setSourceBotId] = useState('');
 const [replaceExisting, setReplaceExisting] = useState(false);
 const [result, setResult] = useState<{ summary: { total: number; succeeded: number; failed: number }; results: { text: string; success: boolean; error?: string }[]; sourceBotName: string; targetBotName: string } | null>(null);

 const queryClient = useQueryClient();
 const importMutation = useMutation({
 mutationFn: () => copyRejectionReasonsToBot(sourceBotId, currentBotId, replaceExisting),
 onSuccess: (data) => {
 setResult(data);
 queryClient.invalidateQueries({ queryKey: ['rejection-reasons-all'] });
 queryClient.invalidateQueries({ queryKey: ['rejection-reason-stats'] });
 },
 });

 if (otherBots.length === 0) {
 return (
 <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-2xl max-w-md w-full mx-4 p-6">
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-3">Import Rejection Reasons</h3>
 <p className="text-[14px] text-[var(--color-text-secondary)]">No other connected bots available.</p>
 <div className="flex justify-end mt-5">
 <button onClick={onClose} className="px-4 py-2.5 text-[14px] font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-colors">Close</button>
 </div>
 </div>
 </div>
 );
 }

 if (result) {
 return (
 <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-2xl max-w-md w-full mx-4 p-6">
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-4">
 {result.summary.failed === 0 ? 'Reasons Imported' : 'Import Complete'}
 </h3>
 <div className="flex items-center gap-3 mb-4">
 <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${result.summary.failed === 0 ? 'bg-green-500/10' : 'bg-amber-500/10'}`}>
 {result.summary.failed === 0 ? (
 <svg className="w-6 h-6 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
 ) : (
 <svg className="w-6 h-6 text-amber-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
 )}
 </div>
 <div>
 <p className="text-[14px] text-[var(--color-text-primary)]">
 <span className="font-semibold">{result.summary.succeeded}</span> of {result.summary.total} reasons imported
 </p>
 <p className="text-[12px] text-[var(--color-text-tertiary)]">{result.sourceBotName} → {result.targetBotName}</p>
 </div>
 </div>
 {result.summary.failed > 0 && (
 <div className="space-y-1.5 mb-4 max-h-40 overflow-y-auto">
 {result.results.filter(r => !r.success).map((r, i) => (
 <div key={i} className="px-3 py-2 bg-red-500/10 rounded-lg">
 <span className="text-[13px] text-red-400">{r.text}: {r.error}</span>
 </div>
 ))}
 </div>
 )}
 <div className="flex justify-end">
 <button onClick={onClose} className="px-5 py-2.5 text-[14px] font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-colors">Done</button>
 </div>
 </div>
 </div>
 );
 }

 return (
 <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-2xl max-w-md w-full mx-4 p-6">
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-1">Import Rejection Reasons</h3>
 <p className="text-[13px] text-[var(--color-text-secondary)] mb-5">
 Import active reasons into <span className="font-medium text-[var(--color-text-primary)]">{currentBotName}</span> from another bot
 </p>

 <div className="mb-4">
 <label className="block text-[13px] text-[var(--color-text-secondary)] mb-2">Source Bot</label>
 <div className="space-y-2">
 {otherBots.map((bot) => (
 <button
 key={bot.id}
 onClick={() => setSourceBotId(bot.id)}
 className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl border text-left transition-all ${
 sourceBotId === bot.id
 ? 'border-blue-500 bg-blue-500/10'
 : 'border-[var(--color-border-default)] hover:bg-[var(--color-surface-tertiary)]'
 }`}
 >
 <div className={`w-2.5 h-2.5 rounded-full shrink-0 ${sourceBotId === bot.id ? 'bg-blue-500' : 'bg-[var(--color-border-strong)]'}`} />
 <span className="text-[14px] text-[var(--color-text-primary)] font-medium">{bot.lobbyName || bot.name}</span>
 </button>
 ))}
 </div>
 </div>

 <label className="flex items-center gap-3 px-4 py-3 rounded-xl bg-[var(--color-surface-secondary)] mb-5 cursor-pointer">
 <input
 type="checkbox"
 checked={replaceExisting}
 onChange={(e) => setReplaceExisting(e.target.checked)}
 className="w-4 h-4 rounded border-[var(--color-border-strong)] text-blue-600 focus:ring-blue-500/40"
 />
 <div>
 <span className="text-[14px] text-[var(--color-text-primary)] font-medium">Replace existing reasons</span>
 <p className="text-[12px] text-[var(--color-text-tertiary)]">Delete existing reasons on this bot first</p>
 </div>
 </label>

 {importMutation.isError && (
 <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-3 mb-4">
 <p className="text-[13px] text-red-400">
 {(importMutation.error as any)?.response?.data?.error || 'Failed to import reasons'}
 </p>
 </div>
 )}

 <div className="flex gap-3 justify-end">
 <button onClick={onClose} disabled={importMutation.isPending} className="px-5 py-2.5 text-[14px] font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-colors">Cancel</button>
 <button
 onClick={() => importMutation.mutate()}
 disabled={!sourceBotId || importMutation.isPending}
 className="px-5 py-2.5 text-[14px] font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-colors disabled:opacity-50"
 >
 {importMutation.isPending ? 'Importing...' : 'Import Reasons'}
 </button>
 </div>
 </div>
 </div>
 );
}

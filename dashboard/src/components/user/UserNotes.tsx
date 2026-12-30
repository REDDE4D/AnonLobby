// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { getUserNotes, addUserNote, deleteUserNote } from '../../api/client';
import { useAuth } from '../../context/AuthContext';

interface UserNotesProps {
 userId: number;
}

function timeAgo(dateStr: string): string {
 const ms = Date.now() - new Date(dateStr).getTime();
 const minutes = Math.floor(ms / 60000);
 const hours = Math.floor(minutes / 60);
 const days = Math.floor(hours / 24);

 if (days > 0) return `${days}d ago`;
 if (hours > 0) return `${hours}h ago`;
 if (minutes > 0) return `${minutes}m ago`;
 return 'Just now';
}

export default function UserNotes({ userId }: UserNotesProps) {
 const queryClient = useQueryClient();
 const { isAdmin, user: sessionUser } = useAuth();
 const [noteText, setNoteText] = useState('');
 const [isExpanded, setIsExpanded] = useState(false);

 const { data, isLoading } = useQuery({
 queryKey: ['user-notes', userId],
 queryFn: () => getUserNotes(userId),
 });

 const addMutation = useMutation({
 mutationFn: (content: string) => addUserNote(userId, content),
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['user-notes', userId] });
 setNoteText('');
 setIsExpanded(false);
 },
 });

 const deleteMutation = useMutation({
 mutationFn: (noteId: number) => deleteUserNote(userId, noteId),
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['user-notes', userId] });
 },
 });

 const notes = data?.notes || [];

 const handleSubmit = (e: React.FormEvent) => {
 e.preventDefault();
 if (noteText.trim()) {
 addMutation.mutate(noteText.trim());
 }
 };

 const canDeleteNote = (authorUserId: number) => {
 if (isAdmin) return true;
 return sessionUser && Number(sessionUser.telegramId) === authorUserId;
 };

 return (
 <div className="glass-panel rounded-2xl p-6">
 <div className="flex items-center justify-between mb-5">
 <h2 className="text-[17px] font-semibold text-[var(--color-text-primary)]">
 Internal Notes
 {notes.length > 0 && (
 <span className="ml-2 text-[13px] font-normal text-[var(--color-text-tertiary)]">
 ({notes.length})
 </span>
 )}
 </h2>
 {!isExpanded && (
 <button
 onClick={() => setIsExpanded(true)}
 className="text-[13px] font-medium text-blue-400 hover:text-blue-700 hover:text-blue-400"
 >
 Add Note
 </button>
 )}
 </div>

 {/* Add Note Form */}
 {isExpanded && (
 <form onSubmit={handleSubmit} className="mb-4">
 <textarea
 value={noteText}
 onChange={(e) => setNoteText(e.target.value)}
 placeholder="Write an internal note about this user..."
 className="w-full px-3 py-2.5 text-[14px] bg-[var(--color-surface-secondary)] border border-white/[0.06] rounded-xl resize-none focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500  text-[var(--color-text-primary)] placeholder:text-[var(--color-text-tertiary)]"
 rows={3}
 maxLength={2000}
 autoFocus
 />
 <div className="flex items-center justify-between mt-2">
 <span className="text-[11px] text-[var(--color-text-tertiary)]">
 {noteText.length}/2000
 </span>
 <div className="flex gap-2">
 <button
 type="button"
 onClick={() => { setIsExpanded(false); setNoteText(''); }}
 className="px-3 py-1.5 text-[13px] font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:text-slate-300"
 >
 Cancel
 </button>
 <button
 type="submit"
 disabled={!noteText.trim() || addMutation.isPending}
 className="px-4 py-1.5 text-[13px] font-medium bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white rounded-lg transition-colors"
 >
 {addMutation.isPending ? 'Saving...' : 'Save'}
 </button>
 </div>
 </div>
 </form>
 )}

 {/* Notes List */}
 {isLoading ? (
 <div className="flex items-center justify-center py-4">
 <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-blue-600" />
 </div>
 ) : notes.length === 0 ? (
 <p className="text-[13px] text-[var(--color-text-tertiary)] text-center py-4">
 No notes yet
 </p>
 ) : (
 <div className="space-y-3">
 {notes.map((note) => (
 <div
 key={note.id}
 className="p-3 bg-yellow-500/5 rounded-xl border border-yellow-100"
 >
 <div className="flex items-start justify-between gap-2">
 <p className="text-[14px] text-[var(--color-text-primary)] whitespace-pre-wrap flex-1">
 {note.content}
 </p>
 {canDeleteNote(note.authorUserId) && (
 <button
 onClick={() => deleteMutation.mutate(note.id)}
 disabled={deleteMutation.isPending}
 className="p-1 text-[var(--color-text-tertiary)] hover:text-red-500 text-slate-400 rounded transition-colors flex-shrink-0"
 title="Delete note"
 >
 <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
 </svg>
 </button>
 )}
 </div>
 <div className="flex items-center gap-2 mt-2 text-[11px] text-[var(--color-text-tertiary)]">
 <span className="font-medium">{note.authorAlias}</span>
 <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
 note.authorRole === 'admin'
 ? 'bg-purple-500/15 text-purple-400'
 : 'bg-blue-100 bg-blue-500/15 text-blue-400'
 }`}>
 {note.authorRole}
 </span>
 <span>{timeAgo(note.createdAt)}</span>
 </div>
 </div>
 ))}
 </div>
 )}
 </div>
 );
}

import { useState, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  getTopics, createTopic, updateTopic, deleteTopic,
  syncTopic, syncAllTopics, closeTopic, reopenTopic,
  pinTopic, unpinTopic, reorderTopics,
} from '../api/topicClient';
import type { LobbyTopic } from '../api/topicClient';
import { useAuth } from '../context/AuthContext';
import { Navigate } from 'react-router-dom';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

/* ------------------------------------------------------------------ */
/*  Sortable topic row                                                 */
/* ------------------------------------------------------------------ */

function SortableTopicRow({
  topic,
  isEditing,
  editName,
  editAdminOnly,
  setEditName,
  setEditAdminOnly,
  onSaveEdit,
  onCancelEdit,
  onStartEdit,
  deleteConfirm,
  onDeleteConfirm,
  onDelete,
  onCancelDelete,
  onSync,
  onToggleClose,
  onTogglePin,
  updatePending,
  deletePending,
  syncPending,
  closePending,
  pinPending,
}: {
  topic: LobbyTopic;
  isEditing: boolean;
  editName: string;
  editAdminOnly: boolean;
  setEditName: (v: string) => void;
  setEditAdminOnly: (v: boolean) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onStartEdit: (t: LobbyTopic) => void;
  deleteConfirm: boolean;
  onDeleteConfirm: () => void;
  onDelete: () => void;
  onCancelDelete: () => void;
  onSync: () => void;
  onToggleClose: () => void;
  onTogglePin: () => void;
  updatePending: boolean;
  deletePending: boolean;
  syncPending: boolean;
  closePending: boolean;
  pinPending: boolean;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: topic.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 50 : undefined,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-2xl p-4 flex items-center gap-3"
    >
      {/* Drag handle */}
      <button
        {...attributes}
        {...listeners}
        className="cursor-grab active:cursor-grabbing p-1 text-gray-300 dark:text-gray-600 hover:text-gray-500 dark:hover:text-gray-400 touch-none"
        title="Drag to reorder"
      >
        <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
          <path d="M7 2a2 2 0 10.001 4.001A2 2 0 007 2zm0 6a2 2 0 10.001 4.001A2 2 0 007 8zm0 6a2 2 0 10.001 4.001A2 2 0 007 14zm6-8a2 2 0 10-.001-4.001A2 2 0 0013 6zm0 2a2 2 0 10.001 4.001A2 2 0 0013 8zm0 6a2 2 0 10.001 4.001A2 2 0 0013 14z" />
        </svg>
      </button>

      {isEditing ? (
        /* Edit mode */
        <div className="flex-1 space-y-3">
          <input
            type="text"
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            maxLength={64}
            className="w-full px-3 py-2 border border-gray-200 dark:border-white/10 rounded-xl bg-white dark:bg-white/5 text-gray-900 dark:text-white text-[14px] focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          />
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={editAdminOnly}
              onChange={(e) => setEditAdminOnly(e.target.checked)}
              className="rounded border-gray-300 dark:border-gray-600"
            />
            <span className="text-[14px] text-gray-700 dark:text-gray-300">Admin-only</span>
          </label>
          <div className="flex gap-2">
            <button
              onClick={onSaveEdit}
              disabled={updatePending || editName.trim().length < 3}
              className="px-3 py-1.5 bg-blue-600 text-white rounded-lg text-[13px] font-medium hover:bg-blue-700 disabled:opacity-50"
            >
              {updatePending ? 'Saving...' : 'Save'}
            </button>
            <button
              onClick={onCancelEdit}
              className="px-3 py-1.5 bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-gray-300 rounded-lg text-[13px] hover:bg-gray-200 dark:hover:bg-white/15"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        /* Display mode */
        <>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[15px] font-medium text-gray-900 dark:text-white truncate">
                {topic.name}
              </span>
              {topic.is_pinned && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300">
                  Pinned
                </span>
              )}
              {topic.is_closed && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-300">
                  Closed
                </span>
              )}
              {topic.is_admin_only && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-purple-100 dark:bg-purple-500/20 text-purple-700 dark:text-purple-300">
                  Admin Only
                </span>
              )}
            </div>
            <p className="text-[13px] text-gray-500 dark:text-gray-400 mt-0.5">
              {topic.userCount} user{topic.userCount !== 1 ? 's' : ''} with thread
            </p>
          </div>

          {deleteConfirm ? (
            <div className="flex items-center gap-2">
              <span className="text-[13px] text-red-600 dark:text-red-400">Delete?</span>
              <button
                onClick={onDelete}
                disabled={deletePending}
                className="px-3 py-1.5 bg-red-600 text-white rounded-lg text-[13px] font-medium hover:bg-red-700 disabled:opacity-50"
              >
                Yes
              </button>
              <button
                onClick={onCancelDelete}
                className="px-3 py-1.5 bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-gray-300 rounded-lg text-[13px]"
              >
                No
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1">
              {/* Close / Reopen */}
              <button
                onClick={onToggleClose}
                disabled={closePending}
                title={topic.is_closed ? 'Reopen topic' : 'Close topic'}
                className={`p-2 transition-colors rounded-lg hover:bg-gray-100 dark:hover:bg-white/10 ${
                  topic.is_closed
                    ? 'text-green-500 hover:text-green-600 dark:hover:text-green-400'
                    : 'text-gray-400 hover:text-red-600 dark:hover:text-red-400'
                } disabled:opacity-50`}
              >
                {topic.is_closed ? (
                  /* Unlock / reopen icon */
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" />
                  </svg>
                ) : (
                  /* Lock / close icon */
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                  </svg>
                )}
              </button>

              {/* Pin / Unpin */}
              <button
                onClick={onTogglePin}
                disabled={pinPending}
                title={topic.is_pinned ? 'Unpin topic' : 'Pin topic'}
                className={`p-2 transition-colors rounded-lg hover:bg-gray-100 dark:hover:bg-white/10 ${
                  topic.is_pinned
                    ? 'text-amber-500 hover:text-amber-600 dark:hover:text-amber-400'
                    : 'text-gray-400 hover:text-amber-600 dark:hover:text-amber-400'
                } disabled:opacity-50`}
              >
                <svg className="w-4 h-4" fill={topic.is_pinned ? 'currentColor' : 'none'} stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z" />
                </svg>
              </button>

              {/* Sync */}
              <button
                onClick={onSync}
                disabled={syncPending}
                title="Sync to all users"
                className="p-2 text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors rounded-lg hover:bg-gray-100 dark:hover:bg-white/10 disabled:opacity-50"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
              </button>

              {/* Edit */}
              <button
                onClick={() => onStartEdit(topic)}
                title="Edit topic"
                className="p-2 text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors rounded-lg hover:bg-gray-100 dark:hover:bg-white/10"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                </svg>
              </button>

              {/* Delete */}
              <button
                onClick={onDeleteConfirm}
                title="Delete topic"
                className="p-2 text-gray-400 hover:text-red-600 dark:hover:text-red-400 transition-colors rounded-lg hover:bg-gray-100 dark:hover:bg-white/10"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Main page                                                          */
/* ------------------------------------------------------------------ */

export default function TopicsPage() {
  const { isAdmin } = useAuth();
  const queryClient = useQueryClient();

  const [showCreate, setShowCreate] = useState(false);
  const [editingTopic, setEditingTopic] = useState<LobbyTopic | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null);
  const [newName, setNewName] = useState('');
  const [newAdminOnly, setNewAdminOnly] = useState(false);
  const [editName, setEditName] = useState('');
  const [editAdminOnly, setEditAdminOnly] = useState(false);

  const { data, isLoading, error } = useQuery({
    queryKey: ['topics'],
    queryFn: getTopics,
    refetchInterval: 15000,
  });

  const createMutation = useMutation({
    mutationFn: createTopic,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['topics'] });
      setShowCreate(false);
      setNewName('');
      setNewAdminOnly(false);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, ...data }: { id: number; name?: string; is_admin_only?: boolean }) =>
      updateTopic(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['topics'] });
      setEditingTopic(null);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteTopic,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['topics'] });
      setDeleteConfirm(null);
    },
  });

  const syncMutation = useMutation({ mutationFn: syncTopic });
  const syncAllMutation = useMutation({ mutationFn: syncAllTopics });

  const closeMutation = useMutation({
    mutationFn: (id: number) => closeTopic(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['topics'] }),
  });

  const reopenMutation = useMutation({
    mutationFn: (id: number) => reopenTopic(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['topics'] }),
  });

  const pinMutation = useMutation({
    mutationFn: (id: number) => pinTopic(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['topics'] }),
  });

  const unpinMutation = useMutation({
    mutationFn: (id: number) => unpinTopic(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['topics'] }),
  });

  const reorderMutation = useMutation({
    mutationFn: reorderTopics,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['topics'] }),
  });

  // DnD sensors
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const topics = data?.topics || [];
  const topicsEnabled = data?.topicsEnabled ?? false;

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) return;

      const oldIndex = topics.findIndex((t) => t.id === active.id);
      const newIndex = topics.findIndex((t) => t.id === over.id);
      if (oldIndex === -1 || newIndex === -1) return;

      const reordered = arrayMove(topics, oldIndex, newIndex);
      // Optimistically update cache
      queryClient.setQueryData(['topics'], (old: any) => ({
        ...old,
        topics: reordered,
      }));
      reorderMutation.mutate(reordered.map((t) => t.id));
    },
    [topics, queryClient, reorderMutation]
  );

  const handleCreate = () => {
    if (!newName.trim() || newName.length < 3 || newName.length > 64) return;
    createMutation.mutate({ name: newName.trim(), is_admin_only: newAdminOnly });
  };

  const handleStartEdit = (topic: LobbyTopic) => {
    setEditingTopic(topic);
    setEditName(topic.name);
    setEditAdminOnly(topic.is_admin_only);
  };

  const handleSaveEdit = () => {
    if (!editingTopic || !editName.trim() || editName.length < 3 || editName.length > 64) return;
    updateMutation.mutate({
      id: editingTopic.id,
      name: editName.trim(),
      is_admin_only: editAdminOnly,
    });
  };

  if (!isAdmin) {
    return <Navigate to="/" replace />;
  }

  if (isLoading) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-gray-900 dark:text-white">Topics</h1>
        <div className="animate-pulse space-y-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-16 bg-gray-200 dark:bg-white/10 rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-gray-900 dark:text-white">Topics</h1>
        <div className="bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 rounded-2xl p-6 text-center">
          <p className="text-[15px] text-red-600 dark:text-red-400">Failed to load topics. Please try again.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-gray-900 dark:text-white">Topics</h1>
          <p className="text-[15px] text-gray-500 dark:text-gray-400 mt-1">
            {topicsEnabled ? (
              <span className="text-green-600 dark:text-green-400">Enabled</span>
            ) : (
              <span className="text-gray-400 dark:text-gray-500">Disabled</span>
            )}
            {' · '}{topics.length} topic{topics.length !== 1 ? 's' : ''}
          </p>
        </div>
        <div className="flex gap-2">
          {topicsEnabled && topics.length > 0 && (
            <button
              onClick={() => syncAllMutation.mutate()}
              disabled={syncAllMutation.isPending}
              className="flex items-center gap-2 px-4 py-2.5 bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-gray-300 rounded-xl hover:bg-gray-200 dark:hover:bg-white/15 transition-colors text-[14px] font-medium disabled:opacity-50"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              {syncAllMutation.isPending ? 'Syncing...' : 'Sync All'}
            </button>
          )}
          {topicsEnabled && (
            <button
              onClick={() => setShowCreate(true)}
              className="flex items-center gap-2 px-4 py-2.5 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition-colors text-[14px] font-medium"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              New Topic
            </button>
          )}
        </div>
      </div>

      {/* Status banner when disabled */}
      {!topicsEnabled && (
        <div className="bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 rounded-2xl p-4">
          <p className="text-[14px] text-amber-700 dark:text-amber-400">
            Topics are currently disabled. Enable them in Settings to use native Telegram forum topics in private chats.
          </p>
        </div>
      )}

      {/* Create modal */}
      {showCreate && (
        <div className="bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-2xl p-6 space-y-4">
          <h2 className="text-[16px] font-semibold text-gray-900 dark:text-white">Create Topic</h2>
          <div>
            <label className="block text-[13px] font-medium text-gray-600 dark:text-gray-400 mb-1.5">Name</label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Topic name (3-64 characters)"
              maxLength={64}
              className="w-full px-3 py-2 border border-gray-200 dark:border-white/10 rounded-xl bg-white dark:bg-white/5 text-gray-900 dark:text-white text-[14px] focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            />
          </div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={newAdminOnly}
              onChange={(e) => setNewAdminOnly(e.target.checked)}
              className="rounded border-gray-300 dark:border-gray-600"
            />
            <span className="text-[14px] text-gray-700 dark:text-gray-300">Admin-only (visible to mod+ only)</span>
          </label>
          <div className="flex gap-2">
            <button
              onClick={handleCreate}
              disabled={createMutation.isPending || newName.trim().length < 3}
              className="px-4 py-2 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition-colors text-[14px] font-medium disabled:opacity-50"
            >
              {createMutation.isPending ? 'Creating...' : 'Create'}
            </button>
            <button
              onClick={() => { setShowCreate(false); setNewName(''); setNewAdminOnly(false); }}
              className="px-4 py-2 bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-gray-300 rounded-xl hover:bg-gray-200 dark:hover:bg-white/15 transition-colors text-[14px]"
            >
              Cancel
            </button>
          </div>
          {createMutation.isError && (
            <p className="text-[13px] text-red-600 dark:text-red-400">
              {(createMutation.error as any)?.response?.data?.error || 'Failed to create topic'}
            </p>
          )}
        </div>
      )}

      {/* Topic list */}
      {topics.length === 0 && topicsEnabled ? (
        <div className="bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-2xl p-8 text-center">
          <p className="text-[15px] text-gray-500 dark:text-gray-400">No topics created yet. Click "New Topic" to get started.</p>
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={topics.map((t) => t.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="space-y-2">
              {topics.map((topic) => (
                <SortableTopicRow
                  key={topic.id}
                  topic={topic}
                  isEditing={editingTopic?.id === topic.id}
                  editName={editName}
                  editAdminOnly={editAdminOnly}
                  setEditName={setEditName}
                  setEditAdminOnly={setEditAdminOnly}
                  onSaveEdit={handleSaveEdit}
                  onCancelEdit={() => setEditingTopic(null)}
                  onStartEdit={handleStartEdit}
                  deleteConfirm={deleteConfirm === topic.id}
                  onDeleteConfirm={() => setDeleteConfirm(topic.id)}
                  onDelete={() => deleteMutation.mutate(topic.id)}
                  onCancelDelete={() => setDeleteConfirm(null)}
                  onSync={() => syncMutation.mutate(topic.id)}
                  onToggleClose={() => {
                    if (topic.is_closed) reopenMutation.mutate(topic.id);
                    else closeMutation.mutate(topic.id);
                  }}
                  onTogglePin={() => {
                    if (topic.is_pinned) unpinMutation.mutate(topic.id);
                    else pinMutation.mutate(topic.id);
                  }}
                  updatePending={updateMutation.isPending}
                  deletePending={deleteMutation.isPending}
                  syncPending={syncMutation.isPending}
                  closePending={closeMutation.isPending || reopenMutation.isPending}
                  pinPending={pinMutation.isPending || unpinMutation.isPending}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      )}
    </div>
  );
}

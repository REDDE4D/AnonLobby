// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  listAppeals,
  approveAppeal,
  rejectAppeal,
  type Appeal,
} from '../api/appealsClient';

type Tab = 'pending' | 'decided';

export default function AppealsPage() {
  const [tab, setTab] = useState<Tab>('pending');
  const [rejectingId, setRejectingId] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const qc = useQueryClient();

  const { data: appeals = [], isLoading } = useQuery<Appeal[]>({
    queryKey: ['appeals', tab],
    queryFn: () => listAppeals(tab),
  });

  const approveMut = useMutation({
    mutationFn: (id: number) => approveAppeal(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['appeals'] }),
  });

  const rejectMut = useMutation({
    mutationFn: (params: { id: number; reason: string }) =>
      rejectAppeal(params.id, params.reason),
    onSuccess: () => {
      setRejectingId(null);
      setRejectReason('');
      qc.invalidateQueries({ queryKey: ['appeals'] });
    },
  });

  return (
    <div className="p-6 max-w-4xl">
      <h1 className="text-2xl font-semibold mb-4">Ban appeals</h1>
      <div className="flex gap-2 border-b mb-4">
        <TabButton active={tab === 'pending'} onClick={() => setTab('pending')}>
          Pending
        </TabButton>
        <TabButton active={tab === 'decided'} onClick={() => setTab('decided')}>
          Decided
        </TabButton>
      </div>

      {isLoading && <p>Loading…</p>}
      {!isLoading && appeals.length === 0 && (
        <p className="text-gray-500">No {tab} appeals.</p>
      )}

      <ul className="space-y-3">
        {appeals.map((a) => (
          <li
            key={a.id}
            className="rounded border border-gray-200 dark:border-gray-700 p-4"
          >
            <div className="flex justify-between items-start gap-4">
              <div className="flex-1">
                <p className="text-xs text-gray-500">
                  Appeal #{a.id} — user_id {a.user_id} —{' '}
                  {new Date(a.created_at).toLocaleString()}
                </p>
                <p className="mt-2 whitespace-pre-wrap">{a.reason}</p>
                {a.status !== 'pending' && (
                  <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
                    {a.status === 'approved' ? '✅ Approved' : '❌ Rejected'} by tg:
                    {a.decided_by}
                    {a.decided_at &&
                      ` on ${new Date(a.decided_at).toLocaleString()}`}
                    {a.decision_reason && (
                      <>
                        <br />
                        Reason: {a.decision_reason}
                      </>
                    )}
                  </p>
                )}
              </div>
              {a.status === 'pending' && (
                <div className="flex gap-2">
                  <button
                    onClick={() => approveMut.mutate(a.id)}
                    disabled={approveMut.isPending}
                    className="px-3 py-1 bg-green-600 text-white rounded text-sm disabled:opacity-50"
                  >
                    Approve
                  </button>
                  <button
                    onClick={() => setRejectingId(a.id)}
                    className="px-3 py-1 bg-red-600 text-white rounded text-sm"
                  >
                    Reject
                  </button>
                </div>
              )}
            </div>
            {rejectingId === a.id && (
              <div className="mt-3 flex gap-2">
                <input
                  type="text"
                  maxLength={500}
                  placeholder="Rejection reason (required, max 500 chars)"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  className="flex-1 rounded border border-gray-300 dark:border-gray-600 dark:bg-gray-800 px-3 py-1 text-sm"
                />
                <button
                  onClick={() =>
                    rejectMut.mutate({ id: a.id, reason: rejectReason })
                  }
                  disabled={!rejectReason.trim() || rejectMut.isPending}
                  className="px-3 py-1 bg-red-600 text-white rounded text-sm disabled:opacity-50"
                >
                  Confirm reject
                </button>
                <button
                  onClick={() => {
                    setRejectingId(null);
                    setRejectReason('');
                  }}
                  className="px-3 py-1 text-sm"
                >
                  Cancel
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={`px-4 py-2 text-sm border-b-2 ${
        active
          ? 'border-blue-600 text-blue-700'
          : 'border-transparent text-gray-600'
      }`}
    >
      {children}
    </button>
  );
}

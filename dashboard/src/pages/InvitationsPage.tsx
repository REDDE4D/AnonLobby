// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  listInvitations,
  getInvitationStats,
  createDirectInvitation,
  approveInvitation,
  rejectInvitation,
  revokeInvitation,
  type DashboardInvitation,
  type InvitationStats,
} from '../api/botClient';
import { useBot } from '../context/BotContext';
import StatCard from '../components/StatCard';
import { PageHeader, Button, Badge, Modal, Input } from '../components/ui';

type StatusFilter = '' | DashboardInvitation['status'];

const STATUS_BADGE_VARIANT: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  pending_review: 'warning',
  approved: 'success',
  used: 'info',
  rejected: 'danger',
  expired: 'neutral',
  cancelled: 'neutral',
};

const PAGE_SIZE = 25;

export default function InvitationsPage() {
  const { currentBot } = useBot();
  const botId = currentBot?.id ?? '';

  const [stats, setStats] = useState<InvitationStats | null>(null);
  const [rows, setRows] = useState<DashboardInvitation[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('');
  const [loading, setLoading] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [createReason, setCreateReason] = useState('');
  const [createExpiryHours, setCreateExpiryHours] = useState<number>(168);
  const [createMaxUses, setCreateMaxUses] = useState<number>(1);
  const [createdLink, setCreatedLink] = useState<string | null>(null);
  const [createLoading, setCreateLoading] = useState(false);

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    if (!botId) return;
    setLoading(true);
    try {
      const [statsRes, listRes] = await Promise.all([
        getInvitationStats(botId),
        listInvitations(botId, { status: statusFilter || undefined, page, limit: PAGE_SIZE }),
      ]);
      setStats(statsRes);
      setRows(listRes.invitations);
      setTotal(listRes.total);
    } finally {
      setLoading(false);
    }
  }, [botId, statusFilter, page]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  function showToast(msg: string) {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(msg);
    toastTimerRef.current = setTimeout(() => setToast(null), 4000);
  }

  function applyStatusFilter(status: StatusFilter) {
    setStatusFilter(status);
    setPage(1);
  }

  async function onApprove(id: number) {
    try {
      const res = await approveInvitation(botId, id);
      if (res.recommenderNotified) {
        showToast(`#${id} approved — link DM'd to recommender`);
      } else {
        showToast(
          `#${id} approved, but couldn't reach recommender (${res.notifyError ?? 'unknown'}). Link: ${res.link}`,
        );
      }
      load();
    } catch {
      showToast(`Failed to approve #${id}`);
    }
  }

  async function onReject(id: number) {
    try {
      await rejectInvitation(botId, id);
      showToast(`#${id} rejected`);
      load();
    } catch {
      showToast(`Failed to reject #${id}`);
    }
  }

  async function onRevoke(id: number) {
    if (!confirm(`Revoke invitation #${id}? The link will stop working.`)) return;
    try {
      await revokeInvitation(botId, id);
      showToast(`#${id} revoked`);
      load();
    } catch {
      showToast(`Failed to revoke #${id}`);
    }
  }

  async function onCreate() {
    if (!botId) return;
    setCreateLoading(true);
    try {
      const res = await createDirectInvitation(botId, {
        reason: createReason.trim() || undefined,
        expiry_hours: createExpiryHours,
        max_uses: createMaxUses,
      });
      setCreatedLink(res.link);
      showToast('Direct invite created');
      load();
    } catch {
      showToast('Failed to create invitation');
    } finally {
      setCreateLoading(false);
    }
  }

  function onCloseCreate() {
    setCreateOpen(false);
    setCreatedLink(null);
    setCreateReason('');
    setCreateExpiryHours(168);
    setCreateMaxUses(1);
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Invitations"
        description="Manage invite links and review pending recommendations"
        accentColor="var(--color-section-content)"
        actions={
          <Button
            variant="primary"
            size="sm"
            onClick={() => setCreateOpen(true)}
            disabled={!botId}
          >
            + Create Direct Invite
          </Button>
        }
      />

      {/* Stats row */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <StatCard
            title="Pending Review"
            value={stats.byStatus['pending_review'] ?? 0}
            color="orange"
          />
          <StatCard
            title="Active Links"
            value={stats.byStatus['approved'] ?? 0}
            color="green"
          />
          <StatCard
            title="Used"
            value={stats.byStatus['used'] ?? 0}
            color="blue"
          />
          <StatCard
            title="Expired"
            value={stats.byStatus['expired'] ?? 0}
            color="gray"
          />
          <StatCard
            title="Strikes Issued"
            value={stats.strikesTotal}
            color="red"
          />
        </div>
      )}

      {/* Filter bar */}
      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-[13px] text-slate-400">Filter:</span>
        {(['', 'pending_review', 'approved', 'used', 'rejected', 'expired', 'cancelled'] as StatusFilter[]).map(
          (s) => (
            <button
              key={s}
              onClick={() => applyStatusFilter(s)}
              className={`px-3 py-1 rounded-lg text-[13px] font-medium transition-colors ${
                statusFilter === s
                  ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
                  : 'bg-white/[0.04] text-slate-400 border border-white/[0.08] hover:bg-white/[0.08] hover:text-slate-200'
              }`}
            >
              {s === '' ? 'All' : s.replaceAll('_', ' ')}
            </button>
          ),
        )}
      </div>

      {/* Table */}
      <div className="glass-panel rounded-xl overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <div className="spinner" style={{ width: 24, height: 24, borderWidth: 2 }} />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-white/[0.06]">
                  {['#', 'Recommender', 'Reason', 'Status', 'Code', 'Expires', 'Used by', 'Created', 'Actions'].map(
                    (h) => (
                      <th
                        key={h}
                        className="px-4 py-3 text-left text-[11px] font-medium text-slate-500 uppercase tracking-wider whitespace-nowrap"
                      >
                        {h}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="px-4 py-3 text-slate-400 font-mono">{r.id}</td>
                    <td className="px-4 py-3 text-slate-200 whitespace-nowrap">
                      {r.recommender_alias ?? `ID:${r.recommender_user_id}`}
                    </td>
                    <td className="px-4 py-3 text-slate-400 max-w-[200px] truncate" title={r.reason ?? ''}>
                      {r.reason ?? '—'}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <Badge variant={STATUS_BADGE_VARIANT[r.status] ?? 'neutral'} dot>
                          {r.status.replaceAll('_', ' ')}
                        </Badge>
                        {r.max_uses > 1 && (
                          <span className="text-[11px] text-slate-400 font-mono">
                            {r.uses_count}/{r.max_uses}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <code className="text-[12px] font-mono text-slate-300 bg-white/[0.04] px-1.5 py-0.5 rounded">
                        {r.invite_code}
                      </code>
                    </td>
                    <td className="px-4 py-3 text-slate-400 whitespace-nowrap">
                      {new Date(r.expires_at).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-slate-400 whitespace-nowrap">
                      {r.used_by_alias ?? (r.used_by_user_id ? `ID:${r.used_by_user_id}` : '—')}
                    </td>
                    <td className="px-4 py-3 text-slate-400 whitespace-nowrap">
                      {new Date(r.created_at).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        {r.status === 'pending_review' && (
                          <>
                            <Button size="sm" variant="success" onClick={() => onApprove(r.id)}>
                              Approve
                            </Button>
                            <Button size="sm" variant="danger" onClick={() => onReject(r.id)}>
                              Reject
                            </Button>
                          </>
                        )}
                        {r.status === 'approved' && (
                          <Button size="sm" variant="warning" onClick={() => onRevoke(r.id)}>
                            Revoke
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-4 py-12 text-center text-slate-500">
                      No invitations match the current filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Pagination */}
      {total > PAGE_SIZE && (
        <div className="flex items-center justify-between">
          <span className="text-[13px] text-slate-500">
            Page {page} of {totalPages} ({total} total)
          </span>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>
              Prev
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={page >= totalPages}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}

      {/* Create direct invite modal */}
      <Modal isOpen={createOpen} onClose={onCloseCreate} title="Create Direct Invite" size="sm">
        {!createdLink ? (
          <div className="space-y-4">
            <Input
              label="Reason (optional)"
              type="text"
              value={createReason}
              onChange={(e) => setCreateReason(e.target.value)}
              maxLength={500}
              placeholder="e.g. Invited by moderator for community event"
            />
            <Input
              label="Expiry (hours)"
              type="number"
              min={1}
              max={8760}
              value={createExpiryHours}
              onChange={(e) => setCreateExpiryHours(parseInt(e.target.value) || 168)}
            />
            <Input
              label="Allowed uses"
              type="number"
              min={1}
              value={createMaxUses}
              onChange={(e) => setCreateMaxUses(Math.max(1, parseInt(e.target.value) || 1))}
            />
            <div className="flex justify-end gap-3 pt-2">
              <Button variant="secondary" size="sm" onClick={onCloseCreate}>
                Cancel
              </Button>
              <Button variant="primary" size="sm" isLoading={createLoading} onClick={onCreate} disabled={!botId}>
                Create Link
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-[13px] text-slate-400">Invite link created successfully:</p>
            <div className="p-3 bg-white/[0.04] rounded-lg border border-white/[0.08]">
              <code className="text-[12px] text-slate-200 break-all">{createdLink}</code>
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  navigator.clipboard.writeText(createdLink);
                  showToast('Copied to clipboard');
                }}
              >
                Copy
              </Button>
              <Button variant="primary" size="sm" onClick={onCloseCreate}>
                Done
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 glass-panel-strong px-4 py-3 rounded-xl text-[13px] text-white shadow-lg animate-scale-in max-w-sm">
          {toast}
        </div>
      )}
    </div>
  );
}

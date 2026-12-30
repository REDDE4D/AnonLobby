// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useQuery } from '@tanstack/react-query';
import { getUserApprovalHistory } from '../../api/client';

interface ApprovalHistoryProps {
 userId: number;
}

const STATUS_STYLES: Record<string, { bg: string; text: string; label: string }> = {
 pending: { bg: 'bg-yellow-500/15', text: 'text-yellow-400', label: 'Pending' },
 approved: { bg: 'bg-green-500/15', text: 'text-green-400', label: 'Approved' },
 rejected: { bg: 'bg-red-500/15', text: 'text-red-400', label: 'Rejected' },
 blocked: { bg: 'bg-red-500/15', text: 'text-red-400', label: 'Blocked' },
};

export default function ApprovalHistory({ userId }: ApprovalHistoryProps) {
 const { data, isLoading } = useQuery({
 queryKey: ['user-approval-history', userId],
 queryFn: () => getUserApprovalHistory(userId),
 });

 if (isLoading) {
 return (
 <div className="glass-panel rounded-2xl p-6">
 <h2 className="text-[17px] font-semibold mb-5 text-[var(--color-text-primary)]">Approval History</h2>
 <div className="animate-pulse space-y-3">
 <div className="h-4 bg-[var(--color-surface-tertiary)] rounded w-1/2" />
 <div className="h-4 bg-[var(--color-surface-tertiary)] rounded w-1/3" />
 </div>
 </div>
 );
 }

 const approvals = data?.approvals || [];

 return (
 <div className="glass-panel rounded-2xl p-6">
 <h2 className="text-[17px] font-semibold mb-5 text-[var(--color-text-primary)]">Approval History</h2>

 {approvals.length === 0 ? (
 <p className="text-[13px] text-[var(--color-text-tertiary)] italic">No approval records</p>
 ) : (
 <div className="space-y-3">
 {approvals.map((approval) => {
 const style = STATUS_STYLES[approval.status] || STATUS_STYLES.pending;
 return (
 <div key={approval.id} className="relative pl-6 pb-3 border-l-2 border-[var(--color-border-default)] last:pb-0">
 {/* Timeline dot */}
 <div className={`absolute -left-[5px] top-1 w-2 h-2 rounded-full ${
 approval.status === 'approved' ? 'bg-green-500' :
 approval.status === 'rejected' || approval.status === 'blocked' ? 'bg-red-500' :
 'bg-yellow-500'
 }`} />

 <div className="flex items-center gap-2 mb-1">
 <span className={`px-2 py-0.5 text-[11px] font-medium rounded-md ${style.bg} ${style.text}`}>
 {style.label}
 </span>
 <span className="text-[11px] text-[var(--color-text-tertiary)]">
 {new Date(approval.createdAt).toLocaleString()}
 </span>
 </div>

 {approval.introductionText && (
 <p className="text-[13px] text-[var(--color-text-primary)] bg-[var(--color-surface-secondary)] rounded-lg p-2.5 mt-1.5 italic">
 "{approval.introductionText}"
 </p>
 )}

 {approval.moderatorAlias && (
 <p className="text-[12px] text-[var(--color-text-tertiary)] mt-1">
 By: {approval.moderatorAlias}
 </p>
 )}
 </div>
 );
 })}
 </div>
 )}
 </div>
 );
}

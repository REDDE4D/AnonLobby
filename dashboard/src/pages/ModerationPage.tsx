import { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import {
  getApprovals,
  getFlags,
  getModerationActions,
  getModerators,
  approveUser,
  rejectUser,
  resolveFlag,
  dismissFlag,
  warnFlagUser,
  banFlagUser,
  banByIdentifier,
  prebanUser,
  getApprovalMedia,
  getMediaProxyUrl,
  getRejectionReasons,
} from '../api/client';
import { useBot } from '../context/BotContext';
import DataTable, { type Column, type FilterValue } from '../components/DataTable';
import MediaPreview from '../components/MediaPreview';
import MediaLightbox from '../components/MediaLightbox';

type Tab = 'approvals' | 'flags' | 'actions';

// SVG Icons
const UserCheckIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
    <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 12l2.25 2.25L21 12" />
  </svg>
);

const FlagIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" d="M3 3v1.5M3 21v-6m0 0l2.77-.693a9 9 0 016.208.682l.108.054a9 9 0 006.086.71l3.114-.732a48.524 48.524 0 01-.005-10.499l-3.11.732a9 9 0 01-6.085-.711l-.108-.054a9 9 0 00-6.208-.682L3 4.5M3 15V4.5" />
  </svg>
);

const ClockIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
  </svg>
);

const CheckIcon = () => (
  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
  </svg>
);

const XMarkIcon = () => (
  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
  </svg>
);

const ShieldCheckIcon = () => (
  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
  </svg>
);

const ExclamationTriangleIcon = () => (
  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
  </svg>
);

const NoSymbolIcon = () => (
  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
  </svg>
);

const ArrowRightOnRectangleIcon = () => (
  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15m3 0l3-3m0 0l-3-3m3 3H9" />
  </svg>
);

const SpeakerXMarkIcon = () => (
  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" d="M17.25 9.75L19.5 12m0 0l2.25 2.25M19.5 12l2.25-2.25M19.5 12l-2.25 2.25m-10.5-6l4.72-4.72a.75.75 0 011.28.531V19.94a.75.75 0 01-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.506-1.938-1.354A9.01 9.01 0 012.25 12c0-.83.112-1.633.322-2.395C2.806 8.757 3.63 8.25 4.51 8.25H6.75z" />
  </svg>
);

const InboxIcon = () => (
  <svg className="w-12 h-12" fill="none" viewBox="0 0 24 24" strokeWidth={1} stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 13.5h3.86a2.25 2.25 0 012.012 1.244l.256.512a2.25 2.25 0 002.013 1.244h3.218a2.25 2.25 0 002.013-1.244l.256-.512a2.25 2.25 0 012.013-1.244h3.859m-19.5.338V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18v-4.162c0-.224-.034-.447-.1-.661L19.24 5.338a2.25 2.25 0 00-2.15-1.588H6.911a2.25 2.25 0 00-2.15 1.588L2.35 13.177a2.25 2.25 0 00-.1.661z" />
  </svg>
);

export default function ModerationPage() {
  const [activeTab, setActiveTab] = useState<Tab>('approvals');
  const [rejectReason, setRejectReason] = useState('');
  const [showRejectModal, setShowRejectModal] = useState<number | null>(null);
  const [showResolveModal, setShowResolveModal] = useState<number | null>(null);
  const [resolution, setResolution] = useState('');
  const [selectedReasonId, setSelectedReasonId] = useState<number | null>(null);
  const [showWarnModal, setShowWarnModal] = useState<number | null>(null);
  const [warnReason, setWarnReason] = useState('');
  const [showBanModal, setShowBanModal] = useState<number | null>(null);
  const [banReason, setBanReason] = useState('');

  // Quick ban/preban state
  const [showQuickBanModal, setShowQuickBanModal] = useState(false);
  const [quickBanIdentifier, setQuickBanIdentifier] = useState('');
  const [quickBanReason, setQuickBanReason] = useState('');
  const [quickBanDuration, setQuickBanDuration] = useState('');
  const [quickBanError, setQuickBanError] = useState('');
  const [quickBanSuccess, setQuickBanSuccess] = useState('');

  const [showPrebanModal, setShowPrebanModal] = useState(false);
  const [prebanTelegramId, setPrebanTelegramId] = useState('');
  const [prebanReason, setPrebanReason] = useState('');
  const [prebanError, setPrebanError] = useState('');
  const [prebanSuccess, setPrebanSuccess] = useState('');

  const queryClient = useQueryClient();
  const { currentBot } = useBot();

  // Only run queries when a bot is selected - prevents 404s before bot ID is set
  const { data: approvals, isLoading: approvalsLoading } = useQuery({
    queryKey: ['approvals', currentBot?.id],
    queryFn: getApprovals,
    enabled: !!currentBot?.id,
  });

  const { data: flags, isLoading: flagsLoading } = useQuery({
    queryKey: ['flags', 'open', currentBot?.id],
    queryFn: () => getFlags('open'),
    enabled: !!currentBot?.id,
  });

  // Fetch rejection reasons when modal is open
  const { data: rejectionReasonsData, isLoading: rejectionReasonsLoading } = useQuery({
    queryKey: ['rejection-reasons', currentBot?.id],
    queryFn: () => getRejectionReasons(),
    enabled: showRejectModal !== null && !!currentBot?.id,
    staleTime: 1000 * 60 * 5, // 5 minutes
  });

  const approveMutation = useMutation({
    mutationFn: approveUser,
    onSuccess: () => queryClient.refetchQueries({ queryKey: ['approvals'] }),
  });

  const rejectMutation = useMutation({
    mutationFn: ({ id, reason, reasonId }: { id: number; reason?: string; reasonId?: number }) =>
      rejectUser(id, reason, reasonId),
    onSuccess: () => {
      queryClient.refetchQueries({ queryKey: ['approvals'] });
      setShowRejectModal(null);
      setRejectReason('');
      setSelectedReasonId(null);
    },
  });

  const resolveFlagMutation = useMutation({
    mutationFn: ({ id, resolution }: { id: number; resolution?: string }) =>
      resolveFlag(id, resolution),
    onSuccess: () => {
      queryClient.refetchQueries({ queryKey: ['flags'] });
      setShowResolveModal(null);
      setResolution('');
    },
  });

  const dismissFlagMutation = useMutation({
    mutationFn: dismissFlag,
    onSuccess: () => queryClient.refetchQueries({ queryKey: ['flags'] }),
  });

  const warnFlagMutation = useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) =>
      warnFlagUser(id, reason),
    onSuccess: () => {
      queryClient.refetchQueries({ queryKey: ['flags'] });
      queryClient.refetchQueries({ queryKey: ['moderation-actions'] });
      setShowWarnModal(null);
      setWarnReason('');
    },
  });

  const banFlagMutation = useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) =>
      banFlagUser(id, reason),
    onSuccess: () => {
      queryClient.refetchQueries({ queryKey: ['flags'] });
      queryClient.refetchQueries({ queryKey: ['moderation-actions'] });
      setShowBanModal(null);
      setBanReason('');
    },
  });

  const quickBanMutation = useMutation({
    mutationFn: ({ identifier, reason, durationHours }: { identifier: string; reason?: string; durationHours?: number }) =>
      banByIdentifier(identifier, reason, durationHours),
    onSuccess: (data) => {
      setQuickBanError('');
      setQuickBanSuccess(`Banned ${data.user?.alias || quickBanIdentifier} successfully.`);
      setQuickBanIdentifier('');
      setQuickBanReason('');
      setQuickBanDuration('');
      queryClient.refetchQueries({ queryKey: ['moderation-actions'] });
    },
    onError: (error: any) => {
      setQuickBanSuccess('');
      setQuickBanError(error.response?.data?.error || 'Failed to ban user');
    },
  });

  const prebanMutation = useMutation({
    mutationFn: ({ telegramId, reason }: { telegramId: number; reason: string }) =>
      prebanUser(telegramId, reason),
    onSuccess: (data) => {
      setPrebanError('');
      setPrebanSuccess(`Prebanned Telegram ID ${prebanTelegramId} as ${data.alias}.`);
      setPrebanTelegramId('');
      setPrebanReason('');
    },
    onError: (error: any) => {
      setPrebanSuccess('');
      setPrebanError(error.response?.data?.error || 'Failed to preban user');
    },
  });

  const tabs = [
    {
      id: 'approvals' as Tab,
      label: 'Pending Approvals',
      icon: <UserCheckIcon />,
      count: approvals?.approvals?.length ?? 0,
    },
    {
      id: 'flags' as Tab,
      label: 'Open Flags',
      icon: <FlagIcon />,
      count: flags?.flags?.length ?? 0,
    },
    {
      id: 'actions' as Tab,
      label: 'Recent Actions',
      icon: <ClockIcon />,
      count: null,
    },
  ];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-gray-900 dark:text-white">
            Moderation
          </h1>
          <p className="text-[15px] text-gray-500 dark:text-gray-400 mt-1">
            Review approvals, flags, and moderation actions
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => { setShowQuickBanModal(true); setQuickBanError(''); setQuickBanSuccess(''); }}
            className="flex items-center gap-2 px-4 py-2.5 bg-red-600 text-white text-[14px] font-medium rounded-xl hover:bg-red-700 transition-colors"
          >
            <NoSymbolIcon />
            Ban User
          </button>
          <button
            onClick={() => { setShowPrebanModal(true); setPrebanError(''); setPrebanSuccess(''); }}
            className="flex items-center gap-2 px-4 py-2.5 bg-gray-100 dark:bg-white/5 text-gray-900 dark:text-white text-[14px] font-medium rounded-xl hover:bg-gray-200 dark:hover:bg-white/10 border border-black/[0.04] dark:border-white/[0.08] transition-colors"
          >
            <ShieldCheckIcon />
            Preban
          </button>
        </div>
      </div>

      {/* Pill-style Tabs */}
      <div className="bg-gray-100 dark:bg-white/5 p-1 rounded-xl inline-flex gap-1 overflow-x-auto scrollbar-hide max-w-full">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-[14px] font-medium transition-all ${
              activeTab === tab.id
                ? 'bg-white dark:bg-[#1c1c1e] shadow text-gray-900 dark:text-white'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
            }`}
          >
            <span className={activeTab === tab.id ? 'text-blue-600 dark:text-blue-400' : ''}>
              {tab.icon}
            </span>
            <span>{tab.label}</span>
            {tab.count !== null && tab.count > 0 && (
              <span
                className={`px-2.5 py-1 text-[12px] font-medium rounded-full ${
                  activeTab === tab.id
                    ? 'bg-blue-100 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400'
                    : 'bg-gray-200 dark:bg-white/10 text-gray-600 dark:text-gray-400'
                }`}
              >
                {tab.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {activeTab === 'approvals' && (
        <ApprovalsTab
          approvals={approvals?.approvals || []}
          isLoading={approvalsLoading || !currentBot?.id}
          onApprove={(id) => approveMutation.mutate(id)}
          onReject={(id) => setShowRejectModal(id)}
          isPending={approveMutation.isPending || rejectMutation.isPending}
          botId={currentBot?.id}
        />
      )}

      {activeTab === 'flags' && (
        <FlagsTab
          flags={flags?.flags || []}
          isLoading={flagsLoading || !currentBot?.id}
          onResolve={(id) => setShowResolveModal(id)}
          onDismiss={(id) => dismissFlagMutation.mutate(id)}
          onWarn={(id) => setShowWarnModal(id)}
          onBan={(id) => setShowBanModal(id)}
          isPending={resolveFlagMutation.isPending || dismissFlagMutation.isPending || warnFlagMutation.isPending || banFlagMutation.isPending}
        />
      )}

      {activeTab === 'actions' && <ActionsTab botId={currentBot?.id} />}

      {/* Reject Modal */}
      {showRejectModal !== null && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-xl max-w-md w-full mx-4 p-4 md:p-6">
            <div className="flex items-center gap-3 mb-5">
              <div className="w-10 h-10 rounded-full bg-red-100 dark:bg-red-500/20 flex items-center justify-center text-red-600 dark:text-red-400">
                <XMarkIcon />
              </div>
              <h3 className="text-[17px] font-semibold text-gray-900 dark:text-white">
                Reject User
              </h3>
            </div>
            <div className="space-y-4">
              {/* Preset Rejection Reasons */}
              {rejectionReasonsLoading ? (
                <div className="flex items-center justify-center py-4">
                  <div className="animate-spin rounded-full h-6 w-6 border-2 border-blue-600 border-t-transparent"></div>
                </div>
              ) : (rejectionReasonsData?.reasons?.length ?? 0) > 0 ? (
                <div>
                  <label className="block text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-2">
                    Select a reason
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {rejectionReasonsData?.reasons.map((reason) => (
                      <button
                        key={reason.id}
                        onClick={() => {
                          setSelectedReasonId(reason.id);
                          setRejectReason(''); // Clear custom reason when preset is selected
                        }}
                        className={`px-3 py-2 text-[13px] font-medium rounded-xl border transition-colors ${
                          selectedReasonId === reason.id
                            ? 'bg-red-100 dark:bg-red-500/20 border-red-300 dark:border-red-500/40 text-red-700 dark:text-red-400'
                            : 'bg-gray-50 dark:bg-white/5 border-black/[0.04] dark:border-white/[0.08] text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/10'
                        }`}
                      >
                        {reason.text}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* Custom Reason */}
              <div>
                <label className="block text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-2">
                  {(rejectionReasonsData?.reasons?.length ?? 0) > 0 ? 'Or enter custom reason' : 'Reason (optional)'}
                </label>
                <textarea
                  value={rejectReason}
                  onChange={(e) => {
                    setRejectReason(e.target.value);
                    if (e.target.value) {
                      setSelectedReasonId(null); // Clear preset selection when custom text is entered
                    }
                  }}
                  className="w-full px-4 py-3 border border-black/[0.04] dark:border-white/[0.08] rounded-xl bg-gray-50 dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  rows={3}
                  placeholder="Provide a custom reason for rejection..."
                />
              </div>

              <div className="flex gap-3 justify-end pt-2">
                <button
                  onClick={() => {
                    setShowRejectModal(null);
                    setRejectReason('');
                    setSelectedReasonId(null);
                  }}
                  className="px-4 py-2.5 text-[14px] font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/5 rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={() =>
                    rejectMutation.mutate({
                      id: showRejectModal,
                      reason: undefined,
                      reasonId: undefined,
                    })
                  }
                  disabled={rejectMutation.isPending}
                  className="px-4 py-2.5 text-[14px] font-medium bg-gray-500 text-white rounded-xl hover:bg-gray-600 disabled:opacity-50 transition-colors"
                >
                  No Reason
                </button>
                <button
                  onClick={() => {
                    const selectedReason = rejectionReasonsData?.reasons.find(r => r.id === selectedReasonId);
                    rejectMutation.mutate({
                      id: showRejectModal,
                      reason: rejectReason || selectedReason?.text || undefined,
                      reasonId: selectedReasonId || undefined,
                    });
                  }}
                  disabled={rejectMutation.isPending || (!selectedReasonId && !rejectReason)}
                  className="px-4 py-2.5 text-[14px] font-medium bg-red-600 text-white rounded-xl hover:bg-red-700 disabled:opacity-50 transition-colors"
                >
                  Reject User
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Resolve Modal */}
      {showResolveModal !== null && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-xl max-w-md w-full mx-4 p-4 md:p-6">
            <div className="flex items-center gap-3 mb-5">
              <div className="w-10 h-10 rounded-full bg-green-100 dark:bg-green-500/20 flex items-center justify-center text-green-600 dark:text-green-400">
                <ShieldCheckIcon />
              </div>
              <h3 className="text-[17px] font-semibold text-gray-900 dark:text-white">
                Resolve Flag
              </h3>
            </div>
            <div className="space-y-4">
              <div>
                <label className="block text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-2">
                  Resolution note
                </label>
                <textarea
                  value={resolution}
                  onChange={(e) => setResolution(e.target.value)}
                  className="w-full px-4 py-3 border border-black/[0.04] dark:border-white/[0.08] rounded-xl bg-gray-50 dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  rows={3}
                  placeholder="Describe how the issue was resolved..."
                />
              </div>
              <div className="flex gap-3 justify-end pt-2">
                <button
                  onClick={() => setShowResolveModal(null)}
                  className="px-4 py-2.5 text-[14px] font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/5 rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={() =>
                    resolveFlagMutation.mutate({
                      id: showResolveModal,
                      resolution: resolution || undefined,
                    })
                  }
                  disabled={resolveFlagMutation.isPending}
                  className="px-4 py-2.5 text-[14px] font-medium bg-green-600 text-white rounded-xl hover:bg-green-700 disabled:opacity-50 transition-colors"
                >
                  Resolve Flag
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Warn Modal */}
      {showWarnModal !== null && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-xl max-w-md w-full mx-4 p-4 md:p-6">
            <div className="flex items-center gap-3 mb-5">
              <div className="w-10 h-10 rounded-full bg-orange-100 dark:bg-orange-500/20 flex items-center justify-center text-orange-600 dark:text-orange-400">
                <ExclamationTriangleIcon />
              </div>
              <h3 className="text-[17px] font-semibold text-gray-900 dark:text-white">
                Issue Warning
              </h3>
            </div>
            <div className="space-y-4">
              <p className="text-[14px] text-gray-600 dark:text-gray-400">
                This will issue a warning to the flagged user. After 3 warnings, the user will be automatically banned.
              </p>
              <div>
                <label className="block text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-2">
                  Warning reason
                </label>
                <textarea
                  value={warnReason}
                  onChange={(e) => setWarnReason(e.target.value)}
                  className="w-full px-4 py-3 border border-black/[0.04] dark:border-white/[0.08] rounded-xl bg-gray-50 dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-orange-500/40"
                  rows={3}
                  placeholder="Content flagged as inappropriate"
                />
              </div>
              <div className="flex gap-3 justify-end pt-2">
                <button
                  onClick={() => {
                    setShowWarnModal(null);
                    setWarnReason('');
                  }}
                  className="px-4 py-2.5 text-[14px] font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/5 rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={() =>
                    warnFlagMutation.mutate({
                      id: showWarnModal,
                      reason: warnReason || 'Content flagged as inappropriate',
                    })
                  }
                  disabled={warnFlagMutation.isPending}
                  className="px-4 py-2.5 text-[14px] font-medium bg-orange-600 text-white rounded-xl hover:bg-orange-700 disabled:opacity-50 transition-colors"
                >
                  Issue Warning
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Ban Modal */}
      {showBanModal !== null && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-xl max-w-md w-full mx-4 p-4 md:p-6">
            <div className="flex items-center gap-3 mb-5">
              <div className="w-10 h-10 rounded-full bg-red-100 dark:bg-red-500/20 flex items-center justify-center text-red-600 dark:text-red-400">
                <NoSymbolIcon />
              </div>
              <h3 className="text-[17px] font-semibold text-gray-900 dark:text-white">
                Ban User
              </h3>
            </div>
            <div className="space-y-4">
              <p className="text-[14px] text-gray-600 dark:text-gray-400">
                This will permanently ban the flagged user from the lobby. This action cannot be easily undone.
              </p>
              <div>
                <label className="block text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-2">
                  Ban reason
                </label>
                <textarea
                  value={banReason}
                  onChange={(e) => setBanReason(e.target.value)}
                  className="w-full px-4 py-3 border border-black/[0.04] dark:border-white/[0.08] rounded-xl bg-gray-50 dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-red-500/40"
                  rows={3}
                  placeholder="Content flagged as inappropriate - banned"
                />
              </div>
              <div className="flex gap-3 justify-end pt-2">
                <button
                  onClick={() => {
                    setShowBanModal(null);
                    setBanReason('');
                  }}
                  className="px-4 py-2.5 text-[14px] font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/5 rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={() =>
                    banFlagMutation.mutate({
                      id: showBanModal,
                      reason: banReason || 'Content flagged as inappropriate - banned',
                    })
                  }
                  disabled={banFlagMutation.isPending}
                  className="px-4 py-2.5 text-[14px] font-medium bg-red-600 text-white rounded-xl hover:bg-red-700 disabled:opacity-50 transition-colors"
                >
                  Ban User
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Quick Ban Modal */}
      {showQuickBanModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-xl max-w-md w-full mx-4 p-4 md:p-6">
            <div className="flex items-center gap-3 mb-5">
              <div className="w-10 h-10 rounded-full bg-red-100 dark:bg-red-500/20 flex items-center justify-center text-red-600 dark:text-red-400">
                <NoSymbolIcon />
              </div>
              <h3 className="text-[17px] font-semibold text-gray-900 dark:text-white">
                Ban User
              </h3>
            </div>
            <div className="space-y-4">
              <p className="text-[14px] text-gray-600 dark:text-gray-400">
                Ban an existing user by alias, @username, or Telegram ID.
              </p>
              {quickBanError && (
                <div className="px-4 py-3 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 rounded-xl text-[14px] text-red-700 dark:text-red-400">
                  {quickBanError}
                </div>
              )}
              {quickBanSuccess && (
                <div className="px-4 py-3 bg-green-50 dark:bg-green-500/10 border border-green-200 dark:border-green-500/20 rounded-xl text-[14px] text-green-700 dark:text-green-400">
                  {quickBanSuccess}
                </div>
              )}
              <div>
                <label className="block text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-2">
                  User identifier
                </label>
                <input
                  type="text"
                  value={quickBanIdentifier}
                  onChange={(e) => setQuickBanIdentifier(e.target.value)}
                  className="w-full px-4 py-3 border border-black/[0.04] dark:border-white/[0.08] rounded-xl bg-gray-50 dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-red-500/40"
                  placeholder="alias, @username, or Telegram ID"
                />
              </div>
              <div>
                <label className="block text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-2">
                  Reason
                </label>
                <textarea
                  value={quickBanReason}
                  onChange={(e) => setQuickBanReason(e.target.value)}
                  className="w-full px-4 py-3 border border-black/[0.04] dark:border-white/[0.08] rounded-xl bg-gray-50 dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-red-500/40"
                  rows={2}
                  placeholder="Ban reason"
                />
              </div>
              <div>
                <label className="block text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-2">
                  Duration (hours, 0 or empty = permanent)
                </label>
                <input
                  type="number"
                  value={quickBanDuration}
                  onChange={(e) => setQuickBanDuration(e.target.value)}
                  className="w-full px-4 py-3 border border-black/[0.04] dark:border-white/[0.08] rounded-xl bg-gray-50 dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-red-500/40"
                  placeholder="0"
                  min="0"
                />
              </div>
              <div className="flex gap-3 justify-end pt-2">
                <button
                  onClick={() => {
                    setShowQuickBanModal(false);
                    setQuickBanIdentifier('');
                    setQuickBanReason('');
                    setQuickBanDuration('');
                    setQuickBanError('');
                    setQuickBanSuccess('');
                  }}
                  className="px-4 py-2.5 text-[14px] font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/5 rounded-xl transition-colors"
                >
                  Close
                </button>
                <button
                  onClick={() => {
                    if (!quickBanIdentifier.trim()) {
                      setQuickBanError('Please enter a user identifier');
                      return;
                    }
                    setQuickBanError('');
                    setQuickBanSuccess('');
                    quickBanMutation.mutate({
                      identifier: quickBanIdentifier.trim(),
                      reason: quickBanReason || undefined,
                      durationHours: quickBanDuration ? Number(quickBanDuration) : undefined,
                    });
                  }}
                  disabled={quickBanMutation.isPending}
                  className="px-4 py-2.5 text-[14px] font-medium bg-red-600 text-white rounded-xl hover:bg-red-700 disabled:opacity-50 transition-colors"
                >
                  {quickBanMutation.isPending ? 'Banning...' : 'Ban User'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Preban Modal */}
      {showPrebanModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-xl max-w-md w-full mx-4 p-4 md:p-6">
            <div className="flex items-center gap-3 mb-5">
              <div className="w-10 h-10 rounded-full bg-amber-100 dark:bg-amber-500/20 flex items-center justify-center text-amber-600 dark:text-amber-400">
                <ShieldCheckIcon />
              </div>
              <h3 className="text-[17px] font-semibold text-gray-900 dark:text-white">
                Preban User
              </h3>
            </div>
            <div className="space-y-4">
              <p className="text-[14px] text-gray-600 dark:text-gray-400">
                Preemptively ban a Telegram ID before they join the lobby. The ban will be enforced when they try to start the bot.
              </p>
              {prebanError && (
                <div className="px-4 py-3 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 rounded-xl text-[14px] text-red-700 dark:text-red-400">
                  {prebanError}
                </div>
              )}
              {prebanSuccess && (
                <div className="px-4 py-3 bg-green-50 dark:bg-green-500/10 border border-green-200 dark:border-green-500/20 rounded-xl text-[14px] text-green-700 dark:text-green-400">
                  {prebanSuccess}
                </div>
              )}
              <div>
                <label className="block text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-2">
                  Telegram ID
                </label>
                <input
                  type="number"
                  value={prebanTelegramId}
                  onChange={(e) => setPrebanTelegramId(e.target.value)}
                  className="w-full px-4 py-3 border border-black/[0.04] dark:border-white/[0.08] rounded-xl bg-gray-50 dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                  placeholder="123456789"
                />
              </div>
              <div>
                <label className="block text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-2">
                  Reason
                </label>
                <textarea
                  value={prebanReason}
                  onChange={(e) => setPrebanReason(e.target.value)}
                  className="w-full px-4 py-3 border border-black/[0.04] dark:border-white/[0.08] rounded-xl bg-gray-50 dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
                  rows={2}
                  placeholder="Preemptive ban reason"
                />
              </div>
              <div className="flex gap-3 justify-end pt-2">
                <button
                  onClick={() => {
                    setShowPrebanModal(false);
                    setPrebanTelegramId('');
                    setPrebanReason('');
                    setPrebanError('');
                    setPrebanSuccess('');
                  }}
                  className="px-4 py-2.5 text-[14px] font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/5 rounded-xl transition-colors"
                >
                  Close
                </button>
                <button
                  onClick={() => {
                    const tid = Number(prebanTelegramId);
                    if (!tid || isNaN(tid)) {
                      setPrebanError('Please enter a valid Telegram ID');
                      return;
                    }
                    if (!prebanReason.trim()) {
                      setPrebanError('Please enter a reason');
                      return;
                    }
                    setPrebanError('');
                    setPrebanSuccess('');
                    prebanMutation.mutate({
                      telegramId: tid,
                      reason: prebanReason.trim(),
                    });
                  }}
                  disabled={prebanMutation.isPending}
                  className="px-4 py-2.5 text-[14px] font-medium bg-amber-600 text-white rounded-xl hover:bg-amber-700 disabled:opacity-50 transition-colors"
                >
                  {prebanMutation.isPending ? 'Prebanning...' : 'Preban User'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Custom hook for intersection observer (lazy loading)
function useInView(options?: IntersectionObserverInit) {
  const ref = useRef<HTMLDivElement>(null);
  const [isInView, setIsInView] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        // Once it's in view, keep it in view (don't unload)
        if (entry.isIntersecting) {
          setIsInView(true);
        }
      },
      { threshold: 0.1, rootMargin: '100px', ...options }
    );

    observer.observe(element);
    return () => observer.disconnect();
  }, [options]);

  return { ref, isInView };
}

// Single approval card with media preview
function ApprovalCard({
  approval,
  onApprove,
  onReject,
  isPending,
  botId,
}: {
  approval: any;
  onApprove: (id: number) => void;
  onReject: (id: number) => void;
  isPending: boolean;
  botId: string | undefined;
}) {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState(0);
  const { ref: cardRef, isInView } = useInView();

  // Only fetch media when card is visible (lazy loading) and bot is selected
  const { data: mediaData, isLoading: mediaLoading } = useQuery({
    queryKey: ['approval-media', approval.id, botId],
    queryFn: () => getApprovalMedia(approval.id),
    staleTime: 1000 * 60 * 5, // 5 minutes
    enabled: isInView && approval.messageIds && approval.messageIds.length > 0 && !!botId,
  });

  const media = mediaData?.media || [];

  const handleMediaClick = (index: number) => {
    setLightboxIndex(index);
    setLightboxOpen(true);
  };

  return (
    <div ref={cardRef} className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-4 sm:p-6">
      <div className="flex flex-col sm:flex-row items-start gap-4">
        <div className="w-12 h-12 rounded-full bg-gradient-to-br from-blue-500 to-blue-600 flex items-center justify-center text-white font-semibold text-lg hidden sm:flex">
          {(approval.user?.alias?.[0] || approval.user?.firstName?.[0] || '?').toUpperCase()}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="font-semibold text-[15px] text-gray-900 dark:text-white">
              {approval.user?.alias || approval.user?.firstName || 'Unknown User'}
            </h3>
            {approval.user?.username && (
              <span className="text-[13px] text-gray-500 dark:text-gray-400">
                @{approval.user.username}
              </span>
            )}
            <span className="px-2.5 py-1 text-[12px] font-medium rounded-full bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-400">
              Pending
            </span>
          </div>
          <p className="text-[13px] text-gray-500 dark:text-gray-400 mt-1">
            Telegram ID: {approval.user?.telegramId}
          </p>

          {/* Introduction Text */}
          {approval.introductionText && (
            <div className="mt-4 p-4 bg-gray-50 dark:bg-white/5 rounded-xl border border-black/[0.02] dark:border-white/[0.04]">
              <p className="text-[14px] text-gray-600 dark:text-gray-300 leading-relaxed">
                {approval.introductionText}
              </p>
            </div>
          )}

          {/* Media Preview Section */}
          {approval.messageIds && approval.messageIds.length > 0 && (
            <div className="mt-4">
              <p className="text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-2">
                Submitted Media ({media.length || '...'})
              </p>
              <MediaPreview
                media={media}
                maxVisible={6}
                onItemClick={handleMediaClick}
                isLoading={mediaLoading || !isInView || !botId}
              />
            </div>
          )}

          <p className="text-[12px] text-gray-400 dark:text-gray-500 mt-3">
            Submitted {new Date(approval.createdAt).toLocaleString()}
          </p>
        </div>
        <div className="flex gap-2 flex-shrink-0 w-full sm:w-auto">
          <button
            onClick={() => onApprove(approval.id)}
            disabled={isPending}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-green-600 text-white rounded-xl hover:bg-green-700 disabled:opacity-50 transition-colors flex-1 sm:flex-initial"
          >
            <CheckIcon />
            Approve
          </button>
          <button
            onClick={() => onReject(approval.id)}
            disabled={isPending}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-red-600 text-white rounded-xl hover:bg-red-700 disabled:opacity-50 transition-colors flex-1 sm:flex-initial"
          >
            <XMarkIcon />
            Reject
          </button>
        </div>
      </div>

      {/* Media Lightbox */}
      <MediaLightbox
        media={media}
        currentIndex={lightboxIndex}
        isOpen={lightboxOpen}
        onClose={() => setLightboxOpen(false)}
        onIndexChange={setLightboxIndex}
      />
    </div>
  );
}

function ApprovalsTab({
  approvals,
  isLoading,
  onApprove,
  onReject,
  isPending,
  botId,
}: {
  approvals: any[];
  isLoading: boolean;
  onApprove: (id: number) => void;
  onReject: (id: number) => void;
  isPending: boolean;
  botId: string | undefined;
}) {
  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-2 border-blue-600 border-t-transparent"></div>
      </div>
    );
  }

  if (!approvals.length) {
    return (
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-12 text-center">
        <div className="text-gray-300 dark:text-gray-600 mb-4 flex justify-center">
          <InboxIcon />
        </div>
        <p className="text-[15px] font-medium text-gray-500 dark:text-gray-400">
          No pending approvals
        </p>
        <p className="text-[13px] text-gray-400 dark:text-gray-500 mt-1">
          New user requests will appear here
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {approvals.map((approval) => (
        <ApprovalCard
          key={approval.id}
          approval={approval}
          onApprove={onApprove}
          onReject={onReject}
          isPending={isPending}
          botId={botId}
        />
      ))}
    </div>
  );
}

function FlagsTab({
  flags,
  isLoading,
  onResolve,
  onDismiss,
  onWarn,
  onBan,
  isPending,
}: {
  flags: any[];
  isLoading: boolean;
  onResolve: (id: number) => void;
  onDismiss: (id: number) => void;
  onWarn: (id: number) => void;
  onBan: (id: number) => void;
  isPending: boolean;
}) {
  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-2 border-blue-600 border-t-transparent"></div>
      </div>
    );
  }

  if (!flags.length) {
    return (
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-12 text-center">
        <div className="text-gray-300 dark:text-gray-600 mb-4 flex justify-center">
          <FlagIcon />
        </div>
        <p className="text-[15px] font-medium text-gray-500 dark:text-gray-400">
          No open flags
        </p>
        <p className="text-[13px] text-gray-400 dark:text-gray-500 mt-1">
          Content reports will appear here
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {flags.map((flag) => (
        <div
          key={flag.id}
          className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-4 sm:p-6"
        >
          <div className="flex flex-col sm:flex-row items-start gap-4">
            <div className="w-10 h-10 rounded-full bg-red-100 dark:bg-red-500/20 flex items-center justify-center text-red-600 dark:text-red-400 flex-shrink-0 hidden sm:flex">
              <FlagIcon />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-[15px] text-red-600 dark:text-red-400">
                  {flag.flaggedAlias}
                </span>
                <span className="text-[13px] text-gray-400 dark:text-gray-500">flagged by</span>
                <span className="text-[14px] text-gray-600 dark:text-gray-300">
                  {flag.reporterAlias}
                </span>
              </div>

              {/* Flagged reason */}
              {flag.reason && (
                <div className="mt-3 p-3 bg-amber-50 dark:bg-amber-500/10 rounded-xl border border-amber-100 dark:border-amber-500/20">
                  <p className="text-[13px] text-amber-800 dark:text-amber-300">
                    <span className="font-medium">Reason: </span>{flag.reason}
                  </p>
                </div>
              )}

              {/* Flagged content */}
              <div className="mt-4 p-4 bg-gray-50 dark:bg-white/5 rounded-xl border border-gray-200 dark:border-white/10">
                <p className="text-[11px] uppercase tracking-wider text-gray-400 dark:text-gray-500 font-medium mb-2">
                  Flagged Content
                </p>
                <FlaggedContent message={flag.message} />
              </div>

              <p className="text-[12px] text-gray-400 dark:text-gray-500 mt-3">
                Reported {new Date(flag.createdAt).toLocaleString()}
              </p>
            </div>
            <div className="flex flex-col gap-2 flex-shrink-0 w-full sm:w-auto">
              {/* Action buttons - 2x2 grid */}
              <div className="flex gap-2">
                <button
                  onClick={() => onWarn(flag.id)}
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-orange-600 text-white rounded-xl hover:bg-orange-700 disabled:opacity-50 transition-colors"
                  title="Issue a warning to the flagged user"
                >
                  <ExclamationTriangleIcon />
                  Warn
                </button>
                <button
                  onClick={() => onBan(flag.id)}
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-red-600 text-white rounded-xl hover:bg-red-700 disabled:opacity-50 transition-colors"
                  title="Permanently ban the flagged user"
                >
                  <NoSymbolIcon />
                  Ban
                </button>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => onResolve(flag.id)}
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-green-600 text-white rounded-xl hover:bg-green-700 disabled:opacity-50 transition-colors"
                  title="Mark as resolved without action"
                >
                  <ShieldCheckIcon />
                  Resolve
                </button>
                <button
                  onClick={() => onDismiss(flag.id)}
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-gray-500 text-white rounded-xl hover:bg-gray-600 disabled:opacity-50 transition-colors"
                  title="Dismiss as invalid or false report"
                >
                  <XMarkIcon />
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

// Component to display flagged message content
function FlaggedContent({ message }: { message: any }) {
  const [imageError, setImageError] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  if (!message || !message.type) {
    return (
      <p className="text-[13px] text-gray-500 dark:text-gray-400 italic">
        Content not available
      </p>
    );
  }

  const isMedia = ['photo', 'video', 'animation', 'video_note', 'sticker'].includes(message.type);
  const isVideo = ['video', 'animation', 'video_note'].includes(message.type);
  const mediaUrl = message.fileId ? getMediaProxyUrl(message.fileId) : null;

  // Format duration for video
  const formatDuration = (seconds?: number) => {
    if (!seconds) return '';
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <div className="space-y-3">
      {/* Media preview */}
      {isMedia && mediaUrl && !imageError && (
        <div className="relative inline-block">
          {isVideo ? (
            <video
              src={mediaUrl}
              className="max-w-full sm:max-w-[300px] max-h-[200px] rounded-lg object-cover"
              controls
              preload="metadata"
              onError={() => setImageError(true)}
            />
          ) : (
            <>
              {isLoading && (
                <div className="absolute inset-0 bg-gray-100 dark:bg-gray-800 rounded-lg animate-pulse flex items-center justify-center">
                  <div className="w-6 h-6 rounded-full border-2 border-gray-300 border-t-transparent animate-spin"></div>
                </div>
              )}
              <img
                src={mediaUrl}
                alt="Flagged content"
                className={`max-w-full sm:max-w-[300px] max-h-[200px] rounded-lg object-cover ${isLoading ? 'opacity-0' : 'opacity-100'}`}
                onLoad={() => setIsLoading(false)}
                onError={() => {
                  setIsLoading(false);
                  setImageError(true);
                }}
              />
            </>
          )}
          {/* Duration badge for video */}
          {isVideo && message.duration && (
            <div className="absolute bottom-2 right-2 px-1.5 py-0.5 bg-black/70 text-white text-[10px] rounded">
              {formatDuration(message.duration)}
            </div>
          )}
        </div>
      )}

      {/* Media error or unavailable */}
      {isMedia && (imageError || !mediaUrl) && (
        <div className="w-[150px] h-[100px] bg-gray-100 dark:bg-gray-800 rounded-lg flex items-center justify-center">
          <span className="text-[12px] text-gray-400">Media unavailable</span>
        </div>
      )}

      {/* Caption/text content */}
      {message.caption && (
        <p className="text-[14px] text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
          {message.caption}
        </p>
      )}

      {/* Message type badge */}
      <div className="flex items-center gap-2">
        <span className="text-[11px] px-2 py-1 bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300 rounded uppercase">
          {message.type}
        </span>
        {message.createdAt && (
          <span className="text-[11px] text-gray-400">
            Sent {new Date(message.createdAt).toLocaleString()}
          </span>
        )}
      </div>
    </div>
  );
}

function ActionsTab({ botId }: { botId: string | undefined }) {
  const [searchParams, setSearchParams] = useSearchParams();

  // Parse URL params
  const params = useMemo(() => ({
    sortField: searchParams.get('sortField') || 'created_at',
    sortDirection: (searchParams.get('sortDirection') || 'desc') as 'asc' | 'desc',
    actionType: searchParams.get('actionType') || '',
    moderatorId: searchParams.get('moderatorId') || '',
    dateFrom: searchParams.get('dateFrom') || '',
    dateTo: searchParams.get('dateTo') || '',
    userSearch: searchParams.get('userSearch') || '',
    page: parseInt(searchParams.get('actionsPage') || '1'),
  }), [searchParams]);

  const limit = 25;
  const offset = (params.page - 1) * limit;

  // Update URL params helper
  const updateParams = useCallback((updates: Record<string, string | number | undefined>) => {
    const newParams = new URLSearchParams(searchParams);
    Object.entries(updates).forEach(([key, value]) => {
      if (value !== undefined && value !== '' && value !== 0) {
        newParams.set(key, String(value));
      } else {
        newParams.delete(key);
      }
    });
    setSearchParams(newParams, { replace: true });
  }, [searchParams, setSearchParams]);

  // Fetch moderators for filter dropdown
  const { data: moderatorsData } = useQuery({
    queryKey: ['moderators', botId],
    queryFn: getModerators,
    enabled: !!botId,
  });

  // Fetch actions with filters
  const { data, isLoading } = useQuery({
    queryKey: ['moderation-actions', params, botId],
    queryFn: () => getModerationActions({
      limit,
      offset,
      actionType: params.actionType || undefined,
      moderatorId: params.moderatorId ? parseInt(params.moderatorId) : undefined,
      dateFrom: params.dateFrom || undefined,
      dateTo: params.dateTo || undefined,
      userSearch: params.userSearch || undefined,
      sortField: params.sortField,
      sortDirection: params.sortDirection,
    }),
    enabled: !!botId,
  });

  const actions = data?.actions || [];
  const total = data?.total || 0;
  const totalPages = Math.ceil(total / limit);

  // Handlers
  const handleSort = useCallback((field: string, direction: 'asc' | 'desc') => {
    updateParams({ sortField: field, sortDirection: direction, actionsPage: 1 });
  }, [updateParams]);

  const handleFilterChange = useCallback((filters: Record<string, FilterValue>) => {
    const updates: Record<string, string | undefined> = { actionsPage: '1' };
    if (filters.type?.select !== undefined) updates.actionType = filters.type.select;
    if (filters.moderator?.select !== undefined) updates.moderatorId = filters.moderator.select;
    if (filters.date?.dateFrom !== undefined) updates.dateFrom = filters.date.dateFrom;
    if (filters.date?.dateTo !== undefined) updates.dateTo = filters.date.dateTo;
    if (filters.user?.text !== undefined) updates.userSearch = filters.user.text;
    updateParams(updates);
  }, [updateParams]);

  const handlePageChange = useCallback((newPage: number) => {
    updateParams({ actionsPage: newPage });
  }, [updateParams]);

  const clearFilters = useCallback(() => {
    updateParams({
      actionType: undefined,
      moderatorId: undefined,
      dateFrom: undefined,
      dateTo: undefined,
      userSearch: undefined,
      actionsPage: undefined,
    });
  }, [updateParams]);

  // Check if any filters are active
  const hasActiveFilters = !!(params.actionType || params.moderatorId || params.dateFrom || params.dateTo || params.userSearch);

  // Action type options
  const actionTypeOptions = [
    { value: 'ban', label: 'Ban' },
    { value: 'warning', label: 'Warning' },
    { value: 'kick', label: 'Kick' },
    { value: 'mute', label: 'Mute' },
  ];

  // Moderator options
  const moderatorOptions = (moderatorsData?.moderators || []).map(m => ({
    value: String(m.id),
    label: m.alias || `ID: ${m.id}`,
  }));

  // Helper functions for styling
  const getActionIcon = (type: string) => {
    switch (type) {
      case 'ban':
        return <NoSymbolIcon />;
      case 'warning':
        return <ExclamationTriangleIcon />;
      case 'kick':
        return <ArrowRightOnRectangleIcon />;
      case 'mute':
        return <SpeakerXMarkIcon />;
      default:
        return <ShieldCheckIcon />;
    }
  };

  const getActionStyles = (type: string) => {
    switch (type) {
      case 'ban':
        return 'bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-400';
      case 'warning':
        return 'bg-orange-100 dark:bg-orange-500/20 text-orange-700 dark:text-orange-400';
      case 'kick':
        return 'bg-yellow-100 dark:bg-yellow-500/20 text-yellow-700 dark:text-yellow-400';
      case 'mute':
        return 'bg-purple-100 dark:bg-purple-500/20 text-purple-700 dark:text-purple-400';
      default:
        return 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-400';
    }
  };

  // Columns definition
  const columns: Column<any>[] = [
    {
      key: 'type',
      header: 'Type',
      sortable: true,
      sortKey: 'type',
      filterable: true,
      filterType: 'select',
      filterOptions: actionTypeOptions,
      render: (action) => (
        <div className="flex items-center gap-2">
          <div className={`w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 ${getActionStyles(action.type)}`}>
            {getActionIcon(action.type)}
          </div>
          <span className={`px-2 py-0.5 text-[12px] font-medium rounded-full capitalize ${getActionStyles(action.type)}`}>
            {action.type}
          </span>
        </div>
      ),
    },
    {
      key: 'user',
      header: 'User',
      sortable: true,
      sortKey: 'user_alias',
      filterable: true,
      filterType: 'text',
      filterPlaceholder: 'Search user...',
      render: (action) => (
        <span className="font-medium text-gray-900 dark:text-white">
          {action.userAlias || 'Unknown'}
        </span>
      ),
    },
    {
      key: 'reason',
      header: 'Reason',
      className: 'max-w-xs',
      render: (action) => (
        <span className="text-gray-600 dark:text-gray-400 truncate block max-w-xs" title={action.reason}>
          {action.reason || '-'}
        </span>
      ),
    },
    {
      key: 'moderator',
      header: 'Moderator',
      sortable: true,
      sortKey: 'moderator_alias',
      filterable: true,
      filterType: 'select',
      filterOptions: moderatorOptions,
      render: (action) => (
        <span className="text-gray-600 dark:text-gray-400">
          {action.moderatorAlias || 'System'}
        </span>
      ),
    },
    {
      key: 'date',
      header: 'Date',
      sortable: true,
      sortKey: 'created_at',
      filterable: true,
      filterType: 'dateRange',
      render: (action) => (
        <span className="text-gray-500 dark:text-gray-400 text-[13px]">
          {new Date(action.createdAt).toLocaleString()}
        </span>
      ),
    },
  ];

  // Build current filters for DataTable
  const currentFilters: Record<string, FilterValue> = {
    type: { select: params.actionType },
    user: { text: params.userSearch },
    moderator: { select: params.moderatorId },
    date: { dateFrom: params.dateFrom, dateTo: params.dateTo },
  };

  return (
    <div className="space-y-4">
      {/* Active Filters Summary */}
      {hasActiveFilters && (
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[13px] text-gray-500 dark:text-gray-400">Filters:</span>
          {params.actionType && (
            <span className="inline-flex items-center gap-1 px-2 py-1 bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300 rounded-lg text-[12px]">
              Type: {params.actionType}
              <button
                onClick={() => updateParams({ actionType: undefined, actionsPage: 1 })}
                className="hover:text-blue-900 dark:hover:text-blue-100"
              >
                ×
              </button>
            </span>
          )}
          {params.moderatorId && (
            <span className="inline-flex items-center gap-1 px-2 py-1 bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300 rounded-lg text-[12px]">
              Moderator: {moderatorOptions.find(m => m.value === params.moderatorId)?.label || params.moderatorId}
              <button
                onClick={() => updateParams({ moderatorId: undefined, actionsPage: 1 })}
                className="hover:text-blue-900 dark:hover:text-blue-100"
              >
                ×
              </button>
            </span>
          )}
          {params.userSearch && (
            <span className="inline-flex items-center gap-1 px-2 py-1 bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300 rounded-lg text-[12px]">
              User: {params.userSearch}
              <button
                onClick={() => updateParams({ userSearch: undefined, actionsPage: 1 })}
                className="hover:text-blue-900 dark:hover:text-blue-100"
              >
                ×
              </button>
            </span>
          )}
          {(params.dateFrom || params.dateTo) && (
            <span className="inline-flex items-center gap-1 px-2 py-1 bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300 rounded-lg text-[12px]">
              Date: {params.dateFrom || '...'} - {params.dateTo || '...'}
              <button
                onClick={() => updateParams({ dateFrom: undefined, dateTo: undefined, actionsPage: 1 })}
                className="hover:text-blue-900 dark:hover:text-blue-100"
              >
                ×
              </button>
            </span>
          )}
          <button
            onClick={clearFilters}
            className="text-[12px] text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 underline"
          >
            Clear all
          </button>
        </div>
      )}

      {/* Results count */}
      <div className="flex items-center justify-between">
        <p className="text-[13px] text-gray-500 dark:text-gray-400">
          {total} action{total !== 1 ? 's' : ''} found
        </p>
        <button
          onClick={() => updateParams({})}
          className="text-[13px] text-blue-600 dark:text-blue-400 hover:underline"
        >
          Show filters
        </button>
      </div>

      {/* Data Table */}
      <DataTable
        columns={columns}
        data={actions}
        keyField="uniqueId"
        isLoading={isLoading || !botId}
        emptyMessage="No moderation actions found"
        emptyIcon={
          <div className="text-gray-300 dark:text-gray-600 mb-4 flex justify-center">
            <ClockIcon />
          </div>
        }
        sortable
        sortField={params.sortField}
        sortDirection={params.sortDirection}
        onSort={handleSort}
        filters={currentFilters}
        onFilterChange={handleFilterChange}
        showFilters
      />

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between pt-2">
          <p className="text-[13px] text-gray-500 dark:text-gray-400">
            Page {params.page} of {totalPages}
          </p>
          <div className="flex gap-2">
            <button
              onClick={() => handlePageChange(params.page - 1)}
              disabled={params.page <= 1}
              className="px-3 py-1.5 text-[13px] font-medium rounded-lg border border-gray-200 dark:border-gray-700 disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-50 dark:hover:bg-white/5"
            >
              Previous
            </button>
            <button
              onClick={() => handlePageChange(params.page + 1)}
              disabled={params.page >= totalPages}
              className="px-3 py-1.5 text-[13px] font-medium rounded-lg border border-gray-200 dark:border-gray-700 disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-50 dark:hover:bg-white/5"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

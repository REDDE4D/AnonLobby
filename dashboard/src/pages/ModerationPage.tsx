import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  getApprovals,
  getFlags,
  approveUser,
  rejectUser,
  resolveFlag,
  dismissFlag,
  warnFlagUser,
  banFlagUser,
  banByIdentifier,
  prebanUser,
  getRejectionReasons,
} from '../api/client';
import { useBot } from '../context/BotContext';
import { UserCheckIcon, FlagIcon, ClockIcon, NoSymbolIcon, ShieldCheckIcon } from '../components/moderation/icons';
import ApprovalsTab from '../components/moderation/ApprovalsTab';
import FlagsTab from '../components/moderation/FlagsTab';
import ActionsTab from '../components/moderation/ActionsTab';
import {
  RejectModal,
  ResolveModal,
  WarnModal,
  BanModal,
  QuickBanModal,
  PrebanModal,
} from '../components/moderation/ModerationModals';

type Tab = 'approvals' | 'flags' | 'actions';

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

      {/* Modals */}
      {showRejectModal !== null && (
        <RejectModal
          showRejectModal={showRejectModal}
          rejectReason={rejectReason}
          setRejectReason={setRejectReason}
          selectedReasonId={selectedReasonId}
          setSelectedReasonId={setSelectedReasonId}
          rejectionReasonsLoading={rejectionReasonsLoading}
          rejectionReasonsData={rejectionReasonsData}
          onClose={() => {
            setShowRejectModal(null);
            setRejectReason('');
            setSelectedReasonId(null);
          }}
          onRejectNoReason={() =>
            rejectMutation.mutate({
              id: showRejectModal,
              reason: undefined,
              reasonId: undefined,
            })
          }
          onRejectWithReason={() => {
            const selectedReason = rejectionReasonsData?.reasons.find(r => r.id === selectedReasonId);
            rejectMutation.mutate({
              id: showRejectModal,
              reason: rejectReason || selectedReason?.text || undefined,
              reasonId: selectedReasonId || undefined,
            });
          }}
          isPending={rejectMutation.isPending}
        />
      )}

      {showResolveModal !== null && (
        <ResolveModal
          resolution={resolution}
          setResolution={setResolution}
          onClose={() => setShowResolveModal(null)}
          onResolve={() =>
            resolveFlagMutation.mutate({
              id: showResolveModal,
              resolution: resolution || undefined,
            })
          }
          isPending={resolveFlagMutation.isPending}
        />
      )}

      {showWarnModal !== null && (
        <WarnModal
          warnReason={warnReason}
          setWarnReason={setWarnReason}
          onClose={() => {
            setShowWarnModal(null);
            setWarnReason('');
          }}
          onWarn={() =>
            warnFlagMutation.mutate({
              id: showWarnModal,
              reason: warnReason || 'Content flagged as inappropriate',
            })
          }
          isPending={warnFlagMutation.isPending}
        />
      )}

      {showBanModal !== null && (
        <BanModal
          banReason={banReason}
          setBanReason={setBanReason}
          onClose={() => {
            setShowBanModal(null);
            setBanReason('');
          }}
          onBan={() =>
            banFlagMutation.mutate({
              id: showBanModal,
              reason: banReason || 'Content flagged as inappropriate - banned',
            })
          }
          isPending={banFlagMutation.isPending}
        />
      )}

      {showQuickBanModal && (
        <QuickBanModal
          identifier={quickBanIdentifier}
          setIdentifier={setQuickBanIdentifier}
          reason={quickBanReason}
          setReason={setQuickBanReason}
          duration={quickBanDuration}
          setDuration={setQuickBanDuration}
          error={quickBanError}
          success={quickBanSuccess}
          onClose={() => {
            setShowQuickBanModal(false);
            setQuickBanIdentifier('');
            setQuickBanReason('');
            setQuickBanDuration('');
            setQuickBanError('');
            setQuickBanSuccess('');
          }}
          onBan={() => {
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
          isPending={quickBanMutation.isPending}
        />
      )}

      {showPrebanModal && (
        <PrebanModal
          telegramId={prebanTelegramId}
          setTelegramId={setPrebanTelegramId}
          reason={prebanReason}
          setReason={setPrebanReason}
          error={prebanError}
          success={prebanSuccess}
          onClose={() => {
            setShowPrebanModal(false);
            setPrebanTelegramId('');
            setPrebanReason('');
            setPrebanError('');
            setPrebanSuccess('');
          }}
          onPreban={() => {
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
          isPending={prebanMutation.isPending}
        />
      )}
    </div>
  );
}

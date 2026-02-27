import { useState, useCallback } from 'react';
import { useMutation } from '@tanstack/react-query';
import { deployBot } from '../../api/botClient';
import type { ProvisioningConfig } from '../../api/botClient';
import type { WizardState } from './types';
import { initialWizardState } from './types';
import StepIndicator from './StepIndicator';
import Step1TokenForm from './Step1TokenForm';
import Step2GroupsForm from './Step2GroupsForm';
import Step3DatabaseForm from './Step3DatabaseForm';
import Step4SettingsForm from './Step4SettingsForm';
import Step5Review from './Step5Review';
import DeploymentProgress from './DeploymentProgress';

interface CreateBotModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export default function CreateBotModal({ isOpen, onClose, onSuccess }: CreateBotModalProps) {
  const [state, setState] = useState<WizardState>({ ...initialWizardState });

  const onChange = useCallback((updates: Partial<WizardState>) => {
    setState(prev => ({ ...prev, ...updates }));
  }, []);

  const deployMutation = useMutation({
    mutationFn: (config: ProvisioningConfig) => deployBot(config),
    onSuccess: (result) => {
      onChange({
        isDeploying: true,
        deployJobId: result.jobId,
        deployBotId: result.botId,
      });
    },
    onError: (error: any) => {
      onChange({
        deployError: error.response?.data?.error || error.message || 'Failed to start deployment',
      });
    },
  });

  const handleDeploy = () => {
    const isTopicsMode = state.notificationMode !== 'admin_group';
    const routingValue = state.notificationMode === 'topics' ? 'private_topics' as const
      : state.notificationMode === 'both' ? 'both' as const
      : 'admin_group' as const;

    const config: ProvisioningConfig = {
      botToken: state.botToken,
      lobbyName: state.lobbyName,
      botUsername: state.botUsername,
      adminGroupChatId: state.adminGroupChatId || undefined,
      modGroupChatId: state.notificationMode === 'topics'
        ? undefined
        : (state.modSameAsAdmin ? state.adminGroupChatId : state.modGroupChatId) || undefined,
      backupGroupChatId: state.backupGroupChatId || undefined,
      approvalTopicId: state.approvalTopicId || undefined,
      auditLogTopicId: state.auditLogTopicId || undefined,
      botLogTopicId: state.botLogTopicId || undefined,
      flagTopicId: state.flagTopicId || undefined,
      dbName: state.dbName,
      dbUser: state.dbUser,
      dbPassword: state.dbPassword,
      redisHost: state.redisHost,
      redisPort: state.redisPort,
      redisPassword: state.redisPassword || undefined,
      redisDb: state.redisDb,
      queuePrefix: state.queuePrefix,
      initialAdminTelegramId: state.initialAdminTelegramId || undefined,
      weeklyMediaRequirement: state.weeklyMediaRequirement,
      initialMediaRequirement: state.initialMediaRequirement,
      initialMediaWindowMinutes: state.initialMediaWindowMinutes,
      maintenanceMode: state.maintenanceMode,
      healthCheckPort: state.healthCheckPort,
      topicsEnabled: isTopicsMode,
      topicsApprovalRouting: routingValue,
      topicsFlagRouting: routingValue,
      topicsAuditRouting: routingValue,
    };

    deployMutation.mutate(config);
  };

  const canProceed = (step: number): boolean => {
    switch (step) {
      case 1: return state.tokenValidated && !!state.lobbyName;
      case 2:
        if (state.notificationMode === 'topics') {
          return true; // admin group optional, mod group not needed
        }
        return !!state.adminGroupChatId && (state.modSameAsAdmin || !!state.modGroupChatId);
      case 3: return !!state.dbName && !!state.dbUser && !!state.dbPassword && !!state.queuePrefix;
      case 4: return true;
      default: return true;
    }
  };

  const goNext = () => {
    if (state.step < 5) {
      onChange({ step: (state.step + 1) as any });
    }
  };

  const goBack = () => {
    if (state.step > 1) {
      onChange({ step: (state.step - 1) as any });
    }
  };

  const handleClose = () => {
    if (state.isDeploying && state.deployJobId) {
      // Don't close during active deployment
      return;
    }
    setState({ ...initialWizardState });
    onClose();
  };

  const handleDeployComplete = useCallback((_botId: string) => {
    // Will be called by DeploymentProgress when done
  }, []);

  const handleDone = () => {
    setState({ ...initialWizardState });
    onSuccess();
    onClose();
  };

  if (!isOpen) return null;

  const isDeploying = state.isDeploying && state.deployJobId;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
      <div className="bg-white dark:bg-[#1c1c1e] rounded-xl border border-gray-200 dark:border-white/10 p-6 max-w-2xl w-full mx-4 shadow-xl max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-xl font-semibold text-gray-900 dark:text-white">Create New Bot</h2>
          {!isDeploying && (
            <button
              onClick={handleClose}
              className="text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          )}
        </div>

        {isDeploying ? (
          <>
            <DeploymentProgress
              jobId={state.deployJobId!}
              onComplete={handleDeployComplete}
            />
            <div className="flex justify-end mt-6">
              <button
                onClick={handleDone}
                className="px-6 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg font-medium transition-colors"
              >
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            {/* Step Indicator */}
            <StepIndicator currentStep={state.step} totalSteps={5} />

            {/* Step Content */}
            {state.step === 1 && <Step1TokenForm state={state} onChange={onChange} />}
            {state.step === 2 && <Step2GroupsForm state={state} onChange={onChange} />}
            {state.step === 3 && <Step3DatabaseForm state={state} onChange={onChange} />}
            {state.step === 4 && <Step4SettingsForm state={state} onChange={onChange} />}
            {state.step === 5 && <Step5Review state={state} onGoToStep={(step) => onChange({ step })} />}

            {/* Deploy error */}
            {state.deployError && (
              <div className="mt-4 p-3 rounded-lg bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400">
                {state.deployError}
              </div>
            )}

            {/* Navigation */}
            <div className="flex items-center justify-between mt-8 pt-4 border-t border-gray-200 dark:border-white/10">
              <button
                type="button"
                onClick={state.step === 1 ? handleClose : goBack}
                className="px-4 py-2 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors"
              >
                {state.step === 1 ? 'Cancel' : 'Back'}
              </button>

              {state.step < 5 ? (
                <button
                  type="button"
                  onClick={goNext}
                  disabled={!canProceed(state.step)}
                  className="px-6 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg font-medium transition-colors disabled:opacity-50"
                >
                  Next
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleDeploy}
                  disabled={deployMutation.isPending}
                  className="px-6 py-2 bg-green-500 hover:bg-green-600 text-white rounded-lg font-medium transition-colors disabled:opacity-50"
                >
                  {deployMutation.isPending ? 'Starting...' : 'Deploy Bot'}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

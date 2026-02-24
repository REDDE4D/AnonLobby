import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getProvisioningJob } from '../../api/botClient';

interface DeploymentProgressProps {
  jobId: string;
  onComplete: (botId: string) => void;
}

const stepNames = [
  'Validating bot token',
  'Creating database',
  'Creating directory structure',
  'Copying bot code',
  'Writing configuration',
  'Installing dependencies',
  'Running database migrations',
  'Generating PM2 configuration',
  'Starting bot processes',
  'Waiting for health check',
  'Registering in dashboard',
];

export default function DeploymentProgress({ jobId, onComplete }: DeploymentProgressProps) {
  const [hasCompleted, setHasCompleted] = useState(false);

  const { data: job } = useQuery({
    queryKey: ['provisioning-job', jobId],
    queryFn: () => getProvisioningJob(jobId),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status === 'completed' || status === 'failed') return false;
      return 1500;
    },
  });

  useEffect(() => {
    if (job?.status === 'completed' && job.botId && !hasCompleted) {
      setHasCompleted(true);
      onComplete(job.botId);
    }
  }, [job?.status, job?.botId, hasCompleted, onComplete]);

  const isComplete = job?.status === 'completed';
  const isFailed = job?.status === 'failed';
  const isRollingBack = job?.status === 'rolling_back';
  const currentStep = job?.currentStep || 0;
  const totalSteps = job?.totalSteps || stepNames.length;

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-1">
          {isComplete ? 'Deployment Complete' : isFailed ? 'Deployment Failed' : isRollingBack ? 'Rolling Back...' : 'Deploying...'}
        </h3>
        {!isComplete && !isFailed && (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Step {currentStep} of {totalSteps}: {job?.currentStepName || 'Preparing...'}
          </p>
        )}
      </div>

      {/* Progress bar */}
      <div className="w-full bg-gray-200 dark:bg-white/10 rounded-full h-2.5">
        <div
          className={`h-2.5 rounded-full transition-all duration-500 ${
            isFailed || isRollingBack ? 'bg-red-500' : isComplete ? 'bg-green-500' : 'bg-blue-500'
          }`}
          style={{ width: `${isComplete ? 100 : (currentStep / totalSteps) * 100}%` }}
        />
      </div>

      {/* Step list */}
      <div className="space-y-2">
        {stepNames.map((name, index) => {
          const stepNum = index + 1;
          const isCurrentStep = stepNum === currentStep && !isComplete && !isFailed;
          const isCompletedStep = stepNum < currentStep || isComplete;
          const isFailedStep = stepNum === currentStep && isFailed;

          return (
            <div key={stepNum} className="flex items-center gap-3">
              <div className="w-6 h-6 flex items-center justify-center flex-shrink-0">
                {isCompletedStep ? (
                  <svg className="w-5 h-5 text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                  </svg>
                ) : isFailedStep ? (
                  <svg className="w-5 h-5 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                ) : isCurrentStep ? (
                  <div className="w-4 h-4 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
                ) : (
                  <div className="w-4 h-4 rounded-full border-2 border-gray-300 dark:border-white/20" />
                )}
              </div>
              <span
                className={`text-sm ${
                  isCurrentStep
                    ? 'text-blue-500 font-medium'
                    : isCompletedStep
                      ? 'text-gray-500 dark:text-gray-400'
                      : isFailedStep
                        ? 'text-red-500 font-medium'
                        : 'text-gray-400 dark:text-gray-500'
                }`}
              >
                {name}
              </span>
            </div>
          );
        })}
      </div>

      {/* Error message */}
      {isFailed && job?.errorMessage && (
        <div className="p-4 rounded-lg bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400">
          <p className="font-medium mb-1">Error</p>
          <p className="text-sm">{job.errorMessage}</p>
        </div>
      )}

      {/* Success message */}
      {isComplete && (
        <div className="p-4 rounded-lg bg-green-50 dark:bg-green-500/10 text-green-600 dark:text-green-400">
          <p className="font-medium">Bot deployed successfully!</p>
          <p className="text-sm mt-1">The bot is now running and connected to the dashboard.</p>
        </div>
      )}
    </div>
  );
}

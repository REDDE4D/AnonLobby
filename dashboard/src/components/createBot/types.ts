export interface WizardState {
  step: 1 | 2 | 3 | 4 | 5;

  // Step 1
  botToken: string;
  lobbyName: string;
  botUsername: string;
  botFirstName: string;
  tokenValidated: boolean;

  // Step 2
  notificationMode: 'admin_group' | 'topics' | 'both';
  adminGroupChatId: string;
  modGroupChatId: string;
  modSameAsAdmin: boolean;
  backupGroupChatId: string;
  approvalTopicId: string;
  auditLogTopicId: string;
  botLogTopicId: string;
  flagTopicId: string;

  // Step 3
  dbName: string;
  dbUser: string;
  dbPassword: string;
  redisHost: string;
  redisPort: number;
  redisPassword: string;
  redisDb: number;
  queuePrefix: string;

  // Step 4
  initialAdminTelegramId: string;
  weeklyMediaRequirement: number;
  initialMediaRequirement: number;
  initialMediaWindowMinutes: number;
  maintenanceMode: boolean;
  healthCheckPort: number;

  // Deployment state
  isDeploying: boolean;
  deployJobId: string | null;
  deployBotId: string | null;
  deployError: string | null;
}

export const initialWizardState: WizardState = {
  step: 1,
  botToken: '',
  lobbyName: '',
  botUsername: '',
  botFirstName: '',
  tokenValidated: false,
  notificationMode: 'admin_group',
  adminGroupChatId: '',
  modGroupChatId: '',
  modSameAsAdmin: true,
  backupGroupChatId: '',
  approvalTopicId: '',
  auditLogTopicId: '',
  botLogTopicId: '',
  flagTopicId: '',
  dbName: '',
  dbUser: '',
  dbPassword: '',
  redisHost: 'localhost',
  redisPort: 6379,
  redisPassword: '',
  redisDb: 0,
  queuePrefix: '',
  initialAdminTelegramId: '',
  weeklyMediaRequirement: 25,
  initialMediaRequirement: 5,
  initialMediaWindowMinutes: 30,
  maintenanceMode: false,
  healthCheckPort: 3100,
  isDeploying: false,
  deployJobId: null,
  deployBotId: null,
  deployError: null,
};

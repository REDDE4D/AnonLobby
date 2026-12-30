// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

export interface WizardState {
  step: 1 | 2 | 3 | 4 | 5;

  // Step 1
  botToken: string;
  lobbyName: string;
  botUsername: string;
  botFirstName: string;
  tokenValidated: boolean;

  // Step 2
  notificationMode: 'admin_group' | 'topics' | 'both' | 'dashboard';
  adminGroupChatId: string;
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
  federationId: string;
  templateBotId: string;
  settingsCategories: string[];

  // Saved bot profile to apply after deploy
  profileId: string | null;
  // Telegram account that minted the bot — used to apply the profile via @BotFather (covers picture)
  mintedByAccountId: string | null;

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
  federationId: '',
  templateBotId: '',
  settingsCategories: ['quotas', 'moderation', 'relay', 'aliases', 'rate_limits', 'appeals'],
  profileId: null,
  mintedByAccountId: null,
  isDeploying: false,
  deployJobId: null,
  deployBotId: null,
  deployError: null,
};

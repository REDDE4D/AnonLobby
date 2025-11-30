// Session storage interfaces

export interface RuleEditSession {
  icon: string;
  ruleId?: number; // undefined for new rules
}

export interface FlagWarningSession {
  alias: string;
  flagId: number;
  previewMessageId?: number;
}

export interface WelcomeEditSession {
  id?: number;
}

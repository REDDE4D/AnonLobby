// Session storage interfaces

export interface RuleEditSession {
  icon: string;
  ruleId?: number; // undefined for new rules
}

export interface FlagWarningSession {
  alias: string;
  flagId: number;
}

export interface WelcomeEditSession {
  id?: number;
}

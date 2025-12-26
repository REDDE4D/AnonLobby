/**
 * Support ticket system type definitions
 */

export const TICKET_CATEGORIES = {
  bug_report: {
    icon: "🐛",
    label: "Bug Report",
    description: "Report a technical issue or bug",
  },
  question: {
    icon: "❓",
    label: "Question",
    description: "Ask a question about the lobby",
  },
  ban_appeal: {
    icon: "🙏",
    label: "Ban Appeal",
    description: "Appeal a ban or warning",
  },
  report_user: {
    icon: "🚨",
    label: "Report User",
    description: "Report another user's behavior",
  },
  feature_request: {
    icon: "💡",
    label: "Feature Request",
    description: "Suggest a new feature",
  },
  technical_issue: {
    icon: "⚙️",
    label: "Technical Issue",
    description: "Technical problem with bot functionality",
  },
  other: {
    icon: "📝",
    label: "Other",
    description: "Other support requests",
  },
} as const;

export type TicketCategory = keyof typeof TICKET_CATEGORIES;
export type TicketStatus = "open" | "assigned" | "resolved" | "closed";

/**
 * Get category icon for a given category
 */
export function getCategoryIcon(category: TicketCategory): string {
  return TICKET_CATEGORIES[category].icon;
}

/**
 * Get category label for a given category
 */
export function getCategoryLabel(category: TicketCategory): string {
  return TICKET_CATEGORIES[category].label;
}

/**
 * Get icon color for forum topic based on category
 */
export function getIconColorForCategory(category: TicketCategory): number {
  // Telegram topic icon colors (hex values as integers)
  const colors: Record<TicketCategory, number> = {
    bug_report: 0xff6b6b, // Red for bugs
    question: 0x4dabf7, // Blue for questions
    ban_appeal: 0xffd43b, // Yellow for appeals
    report_user: 0xff8787, // Light red for reports
    feature_request: 0xa9e34b, // Green for features
    technical_issue: 0x748ffc, // Purple for technical
    other: 0xadb5bd, // Gray for other
  };
  return colors[category];
}

// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

export function FederationBadge() {
  return (
    <span
      className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-purple-100 text-purple-900 dark:bg-purple-900/40 dark:text-purple-200"
      title="This setting is intended to be the same across all federated bots. Auto-sync is not yet implemented; coordinate manually."
    >
      🌐 Federation-shared
    </span>
  );
}

// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Permission Guard Component
 * Prevents rendering page content when user lacks the required permission.
 * Shows an access denied message instead of the protected content.
 */

import { useAuth } from '../context/AuthContext';
import { useBot } from '../context/BotContext';

interface PermissionGuardProps {
  permission: string;
  /** If true, only super-admins can access */
  superAdminOnly?: boolean;
  children: React.ReactNode;
}

export function PermissionGuard({ permission, superAdminOnly, children }: PermissionGuardProps) {
  const { isSuperAdmin, hasPermission } = useAuth();
  const { currentBot } = useBot();

  if (isSuperAdmin) return <>{children}</>;

  if (superAdminOnly) {
    return <AccessDenied message="This page requires super-admin access." />;
  }

  if (!currentBot?.id) {
    return <AccessDenied message="Please select a bot to continue." />;
  }

  if (!hasPermission(currentBot.id, permission)) {
    return <AccessDenied message="You don't have permission to access this page." />;
  }

  return <>{children}</>;
}

function AccessDenied({ message }: { message: string }) {
  return (
    <div className="flex items-center justify-center min-h-[60vh]">
      <div className="text-center max-w-md">
        <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-red-500/10 flex items-center justify-center">
          <svg className="w-8 h-8 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
          </svg>
        </div>
        <h2 className="text-xl font-semibold text-[var(--color-text-primary)] mb-2">Access Denied</h2>
        <p className="text-[var(--color-text-secondary)]">{message}</p>
      </div>
    </div>
  );
}

export default PermissionGuard;

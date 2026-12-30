// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { BotProvider } from './context/BotContext';
import { SocketProvider } from './context/SocketContext';
import Layout from './components/Layout';
import NotificationToast from './components/NotificationToast';
import { PermissionGuard } from './components/PermissionGuard';

// Lazy-loaded page components for code splitting
const LoginPage = lazy(() => import('./pages/LoginPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const UsersPage = lazy(() => import('./pages/UsersPage'));
const UserDetailPage = lazy(() => import('./pages/UserDetailPage'));
const ArchivedUserDetailPage = lazy(() => import('./pages/ArchivedUserDetailPage'));
const StatsPage = lazy(() => import('./pages/StatsPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const ModerationPage = lazy(() => import('./pages/ModerationPage'));
const SystemPage = lazy(() => import('./pages/SystemPage'));
const AdminPage = lazy(() => import('./pages/AdminPage'));
const BotsPage = lazy(() => import('./pages/BotsPage'));
const MfaSetupPage = lazy(() => import('./pages/MfaSetupPage'));
const SessionsPage = lazy(() => import('./pages/SessionsPage'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));
const RolesPage = lazy(() => import('./pages/RolesPage'));
const RulesPage = lazy(() => import('./pages/RulesPage'));
const InvitationsPage = lazy(() => import('./pages/InvitationsPage'));
const RejectionReasonsPage = lazy(() => import('./pages/RejectionReasonsPage'));
const AnnouncementsPage = lazy(() => import('./pages/AnnouncementsPage'));
const BlockedMediaPage = lazy(() => import('./pages/BlockedMediaPage'));
const CrossBotStatsPage = lazy(() => import('./pages/CrossBotStatsPage'));
const CrossBotUsersPage = lazy(() => import('./pages/CrossBotUsersPage'));
const BotEnvironmentPage = lazy(() => import('./pages/BotEnvironmentPage'));
const AuditLogsPage = lazy(() => import('./pages/AuditLogsPage'));
const VouchersPage = lazy(() => import('./pages/VouchersPage'));
const PurchasesPage = lazy(() => import('./pages/PurchasesPage'));
const TopicsPage = lazy(() => import('./pages/TopicsPage'));
const MultiBanPage = lazy(() => import('./pages/MultiBanPage'));
const BulkAnnouncementsPage = lazy(() => import('./pages/BulkAnnouncementsPage'));
const ArchiveIntegrityPage = lazy(() => import('./pages/ArchiveIntegrityPage'));
const AdminManagementPage = lazy(() => import('./pages/AdminManagementPage'));
const AccountSettingsPage = lazy(() => import('./pages/AccountSettingsPage'));
const CasesPage = lazy(() => import('./pages/CasesPage'));
const CrosspostProtectionPage = lazy(() => import('./pages/CrosspostProtectionPage'));
const FederationPage = lazy(() => import('./pages/FederationPage'));
const AppealsPage = lazy(() => import('./pages/AppealsPage'));
const TelegramAccountsPage = lazy(() => import('./pages/TelegramAccountsPage'));
const BotProfilesPage = lazy(() => import('./pages/BotProfilesPage'));

function PageLoader() {
 return (
 <div className="flex items-center justify-center min-h-[50vh]">
 <div className="spinner" />
 </div>
 );
}

const queryClient = new QueryClient({
 defaultOptions: {
 queries: {
 staleTime: 30000, // 30 seconds
 retry: 1,
 },
 },
});

function App() {
 return (
 <QueryClientProvider client={queryClient}>
 <ThemeProvider>
 <BrowserRouter>
 <AuthProvider>
 <BotProvider>
 <SocketProvider>
 <NotificationToast />
 <Suspense fallback={<PageLoader />}>
 <Routes>
 <Route path="/" element={<LoginPage />} />
 <Route path="/login" element={<LoginPage />} />
 <Route element={<Layout />}>
 {/* Dashboard overview */}
 <Route path="/dashboard" element={<PermissionGuard permission="dashboard.view"><DashboardPage /></PermissionGuard>} />

 {/* User management */}
 <Route path="/users" element={<PermissionGuard permission="users.view"><UsersPage /></PermissionGuard>} />
 <Route path="/users/archived/:archiveId" element={<PermissionGuard permission="users.view"><ArchivedUserDetailPage /></PermissionGuard>} />
 <Route path="/users/:id" element={<PermissionGuard permission="users.view"><UserDetailPage /></PermissionGuard>} />
 <Route path="/moderation" element={<PermissionGuard permission="moderation.view"><ModerationPage /></PermissionGuard>} />
              <Route path="/cases" element={<PermissionGuard permission="moderation.view"><CasesPage /></PermissionGuard>} />
 <Route path="/invitations" element={<PermissionGuard permission="moderation.view"><InvitationsPage /></PermissionGuard>} />
 <Route path="/appeals" element={<PermissionGuard permission="moderation.view"><AppealsPage /></PermissionGuard>} />
 <Route path="/multiban" element={<PermissionGuard permission="moderation.actions"><MultiBanPage /></PermissionGuard>} />

 {/* Analytics */}
 <Route path="/stats" element={<PermissionGuard permission="stats.view"><StatsPage /></PermissionGuard>} />
 <Route path="/network" element={<PermissionGuard permission="stats.view"><CrossBotStatsPage /></PermissionGuard>} />
 <Route path="/network/users" element={<PermissionGuard permission="users.view"><CrossBotUsersPage /></PermissionGuard>} />

 {/* Content management */}
 <Route path="/rules" element={<PermissionGuard permission="rules.manage"><RulesPage /></PermissionGuard>} />
 <Route path="/rejection-reasons" element={<PermissionGuard permission="rejection_reasons.manage"><RejectionReasonsPage /></PermissionGuard>} />
 <Route path="/announcements" element={<PermissionGuard permission="announcements.manage"><AnnouncementsPage /></PermissionGuard>} />
 <Route path="/bulk-announcements" element={<PermissionGuard permission="announcements.manage"><BulkAnnouncementsPage /></PermissionGuard>} />
 <Route path="/blocked-media" element={<PermissionGuard permission="blocked_media.manage"><BlockedMediaPage /></PermissionGuard>} />
 <Route path="/crosspost-protection" element={<PermissionGuard permission="crosspost.manage"><CrosspostProtectionPage /></PermissionGuard>} />
 <Route path="/vouchers" element={<PermissionGuard permission="vouchers.manage"><VouchersPage /></PermissionGuard>} />
 <Route path="/purchases" element={<PermissionGuard permission="vouchers.manage"><PurchasesPage /></PermissionGuard>} />
 <Route path="/topics" element={<PermissionGuard permission="topics.manage"><TopicsPage /></PermissionGuard>} />

 {/* Administration */}
 <Route path="/settings" element={<PermissionGuard permission="settings.manage"><SettingsPage /></PermissionGuard>} />
 <Route path="/roles" element={<PermissionGuard permission="roles.manage"><RolesPage /></PermissionGuard>} />
 <Route path="/environment" element={<PermissionGuard permission="environment.manage"><BotEnvironmentPage /></PermissionGuard>} />
 <Route path="/system" element={<PermissionGuard permission="system.manage"><SystemPage /></PermissionGuard>} />
 <Route path="/admin" element={<PermissionGuard permission="system.manage"><AdminPage /></PermissionGuard>} />
 <Route path="/archive-integrity" element={<PermissionGuard permission="system.manage"><ArchiveIntegrityPage /></PermissionGuard>} />
 <Route path="/audit-logs" element={<PermissionGuard permission="audit_logs.view"><AuditLogsPage /></PermissionGuard>} />

 {/* Super-admin only */}
 <Route path="/bots" element={<PermissionGuard permission="bots.manage" superAdminOnly><BotsPage /></PermissionGuard>} />
 <Route path="/admin-management" element={<PermissionGuard permission="bots.manage" superAdminOnly><AdminManagementPage /></PermissionGuard>} />
 <Route path="/federation" element={<PermissionGuard permission="federation.manage" superAdminOnly><FederationPage /></PermissionGuard>} />
 <Route path="/telegram-accounts" element={<PermissionGuard permission="bots.manage" superAdminOnly><TelegramAccountsPage /></PermissionGuard>} />
 <Route path="/bot-profiles" element={<PermissionGuard permission="bots.manage" superAdminOnly><BotProfilesPage /></PermissionGuard>} />

 {/* User account (no permission needed - own account) */}
 <Route path="/notifications" element={<NotificationsPage />} />
 <Route path="/security/mfa" element={<MfaSetupPage />} />
 <Route path="/security/sessions" element={<SessionsPage />} />
 <Route path="/account" element={<AccountSettingsPage />} />
 </Route>
 </Routes>
 </Suspense>
 </SocketProvider>
 </BotProvider>
 </AuthProvider>
 </BrowserRouter>
 </ThemeProvider>
 </QueryClientProvider>
 );
}

export default App;

import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { BotProvider } from './context/BotContext';
import { SocketProvider } from './context/SocketContext';
import Layout from './components/Layout';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import UsersPage from './pages/UsersPage';
import UserDetailPage from './pages/UserDetailPage';
import ArchivedUserDetailPage from './pages/ArchivedUserDetailPage';
import StatsPage from './pages/StatsPage';
import SettingsPage from './pages/SettingsPage';
import ModerationPage from './pages/ModerationPage';
import SystemPage from './pages/SystemPage';
import AdminPage from './pages/AdminPage';
import BotsPage from './pages/BotsPage';
import MfaSetupPage from './pages/MfaSetupPage';
import SessionsPage from './pages/SessionsPage';
import NotificationsPage from './pages/NotificationsPage';
import NotificationToast from './components/NotificationToast';
import RolesPage from './pages/RolesPage';
import RulesPage from './pages/RulesPage';
import RejectionReasonsPage from './pages/RejectionReasonsPage';
import AnnouncementsPage from './pages/AnnouncementsPage';
import BlockedMediaPage from './pages/BlockedMediaPage';
import CrossBotStatsPage from './pages/CrossBotStatsPage';
import BotEnvironmentPage from './pages/BotEnvironmentPage';
import AuditLogsPage from './pages/AuditLogsPage';
import VouchersPage from './pages/VouchersPage';
import TopicsPage from './pages/TopicsPage';
import MultiBanPage from './pages/MultiBanPage';
import ArchiveIntegrityPage from './pages/ArchiveIntegrityPage';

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
                <Routes>
                  <Route path="/login" element={<LoginPage />} />
                  <Route element={<Layout />}>
                    <Route path="/" element={<DashboardPage />} />
                    <Route path="/bots" element={<BotsPage />} />
                    <Route path="/users" element={<UsersPage />} />
                    <Route path="/users/archived/:archiveId" element={<ArchivedUserDetailPage />} />
                    <Route path="/users/:id" element={<UserDetailPage />} />
                    <Route path="/stats" element={<StatsPage />} />
                    <Route path="/network" element={<CrossBotStatsPage />} />
                    <Route path="/moderation" element={<ModerationPage />} />
                    <Route path="/multiban" element={<MultiBanPage />} />
                    <Route path="/admin" element={<AdminPage />} />
                    <Route path="/notifications" element={<NotificationsPage />} />
                    <Route path="/roles" element={<RolesPage />} />
                    <Route path="/rules" element={<RulesPage />} />
                    <Route path="/rejection-reasons" element={<RejectionReasonsPage />} />
                    <Route path="/announcements" element={<AnnouncementsPage />} />
                    <Route path="/blocked-media" element={<BlockedMediaPage />} />
                    <Route path="/vouchers" element={<VouchersPage />} />
                    <Route path="/topics" element={<TopicsPage />} />
                    <Route path="/settings" element={<SettingsPage />} />
                    <Route path="/environment" element={<BotEnvironmentPage />} />
                    <Route path="/system" element={<SystemPage />} />
                    <Route path="/archive-integrity" element={<ArchiveIntegrityPage />} />
                    <Route path="/audit-logs" element={<AuditLogsPage />} />
                    <Route path="/security/mfa" element={<MfaSetupPage />} />
                    <Route path="/security/sessions" element={<SessionsPage />} />
                  </Route>
                </Routes>
              </SocketProvider>
            </BotProvider>
          </AuthProvider>
        </BrowserRouter>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;

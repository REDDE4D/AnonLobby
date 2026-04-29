import { useEffect } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useBot } from '../context/BotContext';
import { useCollapsibleSections } from '../hooks/useCollapsibleSections';
import BotSwitcher from './BotSwitcher';

interface NavItem {
 to: string;
 label: string;
 icon: string;
 roles: ('mod' | 'admin')[];
 /** Dashboard permission required to see this item (checked against current bot) */
 permission?: string;
}

interface NavSection {
 id: string;
 label: string;
 collapsible: boolean;
 defaultOpen: boolean;
 items: NavItem[];
 roles: ('mod' | 'admin')[];
 sectionColor?: string; // CSS variable for section theming
}

const sections: NavSection[] = [
 {
 id: 'overview',
 label: '',
 collapsible: false,
 defaultOpen: true,
 roles: ['mod', 'admin'],
 sectionColor: 'var(--color-section-overview)',
 items: [
 { to: '/dashboard', label: 'Dashboard', icon: 'home', roles: ['mod', 'admin'], permission: 'dashboard.view' },
 ],
 },
 {
 id: 'users',
 label: 'User Management',
 collapsible: true,
 defaultOpen: true,
 roles: ['mod', 'admin'],
 sectionColor: 'var(--color-section-users)',
 items: [
 { to: '/users', label: 'Users', icon: 'users', roles: ['mod', 'admin'], permission: 'users.view' },
 { to: '/moderation', label: 'Moderation', icon: 'shield', roles: ['mod', 'admin'], permission: 'moderation.view' },
 { to: '/cases', label: 'Cases', icon: 'cases', roles: ['mod', 'admin'], permission: 'moderation.view' },
 { to: '/multiban', label: 'Multiban', icon: 'multiban', roles: ['admin'], permission: 'moderation.actions' },
 ],
 },
 {
 id: 'analytics',
 label: 'Analytics',
 collapsible: true,
 defaultOpen: true,
 roles: ['mod', 'admin'],
 sectionColor: 'var(--color-section-analytics)',
 items: [
 { to: '/stats', label: 'Statistics', icon: 'chart', roles: ['mod', 'admin'], permission: 'stats.view' },
 { to: '/network', label: 'Network', icon: 'network', roles: ['admin'], permission: 'stats.view' },
 { to: '/network/users', label: 'User Search', icon: 'search', roles: ['admin'], permission: 'users.view' },
 ],
 },
 {
 id: 'content',
 label: 'Content',
 collapsible: true,
 defaultOpen: true,
 roles: ['admin'],
 sectionColor: 'var(--color-section-content)',
 items: [
 { to: '/rules', label: 'Rules', icon: 'rules', roles: ['admin'], permission: 'rules.manage' },
 { to: '/rejection-reasons', label: 'Rejection Reasons', icon: 'reasons', roles: ['admin'], permission: 'rejection_reasons.manage' },
 { to: '/announcements', label: 'Announcements', icon: 'megaphone', roles: ['admin'], permission: 'announcements.manage' },
 { to: '/bulk-announcements', label: 'Bulk Announce', icon: 'broadcast', roles: ['admin'], permission: 'announcements.manage' },
 { to: '/blocked-media', label: 'Blocked Media', icon: 'ban', roles: ['admin'], permission: 'blocked_media.manage' },
 { to: '/vouchers', label: 'Vouchers', icon: 'voucher', roles: ['admin'], permission: 'vouchers.manage' },
 { to: '/purchases', label: 'Purchases', icon: 'purchases', roles: ['admin'], permission: 'vouchers.manage' },
 { to: '/topics', label: 'Topics', icon: 'topics', roles: ['admin'], permission: 'topics.manage' },
 ],
 },
 {
 id: 'admin',
 label: 'Administration',
 collapsible: true,
 defaultOpen: true,
 roles: ['admin'],
 sectionColor: 'var(--color-section-admin)',
 items: [
 { to: '/settings', label: 'Settings', icon: 'cog', roles: ['admin'], permission: 'settings.manage' },
 { to: '/roles', label: 'Roles', icon: 'roles_icon', roles: ['admin'], permission: 'roles.manage' },
 { to: '/environment', label: 'Environment', icon: 'server', roles: ['admin'], permission: 'environment.manage' },
 { to: '/system', label: 'System', icon: 'server', roles: ['admin'], permission: 'system.manage' },
 { to: '/admin', label: 'Admin Actions', icon: 'bolt', roles: ['admin'], permission: 'system.manage' },
 { to: '/archive-integrity', label: 'Archive Integrity', icon: 'integrity', roles: ['admin'], permission: 'system.manage' },
 { to: '/audit-logs', label: 'Audit Logs', icon: 'logs', roles: ['admin'], permission: 'audit_logs.view' },
 { to: '/bots', label: 'Bots', icon: 'bots', roles: ['admin'], permission: 'bots.manage' },
 { to: '/admin-management', label: 'Manage Admins', icon: 'shield', roles: ['admin'], permission: 'bots.manage' },
 ],
 },
];

const DEFAULT_OPEN = sections.filter((s) => s.defaultOpen).map((s) => s.id);

const icons: Record<string, React.ReactNode> = {
 home: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12l8.954-8.955a1.126 1.126 0 011.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75M8.25 21h8.25" />
 </svg>
 ),
 users: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z" />
 </svg>
 ),
 chart: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" />
 </svg>
 ),
 shield: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
 </svg>
 ),
 bolt: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 13.5l10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75z" />
 </svg>
 ),
 cog: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z" />
 <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
 </svg>
 ),
 server: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M5.25 14.25h13.5m-13.5 0a3 3 0 01-3-3m3 3a3 3 0 100 6h13.5a3 3 0 100-6m-16.5-3a3 3 0 013-3h13.5a3 3 0 013 3m-19.5 0a4.5 4.5 0 01.9-2.7L5.737 5.1a3.375 3.375 0 012.7-1.35h7.126c1.062 0 2.062.5 2.7 1.35l2.587 3.45a4.5 4.5 0 01.9 2.7m0 0a3 3 0 01-3 3m0 3h.008v.008h-.008v-.008zm0-6h.008v.008h-.008v-.008zm-3 6h.008v.008h-.008v-.008zm0-6h.008v.008h-.008v-.008z" />
 </svg>
 ),
 bots: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
 </svg>
 ),
 rules: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" />
 </svg>
 ),
 reasons: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 6.75h12M8.25 12h12m-12 5.25h12M3.75 6.75h.007v.008H3.75V6.75zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zM3.75 12h.007v.008H3.75V12zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm-.375 5.25h.007v.008H3.75v-.008zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
 </svg>
 ),
 megaphone: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M10.34 15.84c-.688-.06-1.386-.09-2.09-.09H7.5a4.5 4.5 0 110-9h.75c.704 0 1.402-.03 2.09-.09m0 9.18c.253.962.584 1.892.985 2.783.247.55.06 1.21-.463 1.511l-.657.38c-.551.318-1.26.117-1.527-.461a20.845 20.845 0 01-1.44-4.282m3.102.069a18.03 18.03 0 01-.59-4.59c0-1.586.205-3.124.59-4.59m0 9.18a23.848 23.848 0 018.835 2.535M10.34 6.66a23.847 23.847 0 008.835-2.535m0 0A23.74 23.74 0 0018.795 3m.38 1.125a23.91 23.91 0 011.014 5.395m-1.014 8.855c-.118.38-.245.754-.38 1.125m.38-1.125a23.91 23.91 0 001.014-5.395m0-3.46c.495.413.811 1.035.811 1.73 0 .695-.316 1.317-.811 1.73m0-3.46a24.347 24.347 0 010 3.46" />
 </svg>
 ),
 broadcast: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M9.348 14.652a3.75 3.75 0 010-5.304m5.304 0a3.75 3.75 0 010 5.304m-7.425 2.121a6.75 6.75 0 010-9.546m9.546 0a6.75 6.75 0 010 9.546M5.106 18.894c-3.808-3.807-3.808-9.98 0-13.788m13.788 0c3.808 3.807 3.808 9.98 0 13.788M12 12h.008v.008H12V12zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
 </svg>
 ),
 ban: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
 </svg>
 ),
 network: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M12 21a9.004 9.004 0 008.716-6.747M12 21a9.004 9.004 0 01-8.716-6.747M12 21c2.485 0 4.5-4.03 4.5-9S14.485 3 12 3m0 18c-2.485 0-4.5-4.03-4.5-9S9.515 3 12 3m0 0a8.997 8.997 0 017.843 4.582M12 3a8.997 8.997 0 00-7.843 4.582m15.686 0A11.953 11.953 0 0112 10.5c-2.998 0-5.74-1.1-7.843-2.918m15.686 0A8.959 8.959 0 0121 12c0 .778-.099 1.533-.284 2.253m0 0A17.919 17.919 0 0112 16.5c-3.162 0-6.133-.815-8.716-2.247m0 0A9.015 9.015 0 013 12c0-1.605.42-3.113 1.157-4.418" />
 </svg>
 ),
 integrity: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
 </svg>
 ),
 logs: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 00-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25zM6.75 12h.008v.008H6.75V12zm0 3h.008v.008H6.75V15zm0 3h.008v.008H6.75V18z" />
 </svg>
 ),
 voucher: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M21 11.25v8.25a1.5 1.5 0 01-1.5 1.5H5.25a1.5 1.5 0 01-1.5-1.5v-8.25M12 4.875A2.625 2.625 0 109.375 7.5H12m0-2.625V7.5m0-2.625A2.625 2.625 0 1114.625 7.5H12m0 0V21m-8.625-9.75h18c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125h-18c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z" />
 </svg>
 ),
 purchases: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3m-3.75 3h15a2.25 2.25 0 002.25-2.25V6.75A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25v10.5A2.25 2.25 0 004.5 19.5z" />
 </svg>
 ),
 roles_icon: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M15 9h3.75M15 12h3.75M15 15h3.75M4.5 19.5h15a2.25 2.25 0 002.25-2.25V6.75A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25v10.5A2.25 2.25 0 004.5 19.5zm6-10.125a1.875 1.875 0 11-3.75 0 1.875 1.875 0 013.75 0zm1.294 6.336a6.721 6.721 0 01-3.17.789 6.721 6.721 0 01-3.168-.789 3.376 3.376 0 016.338 0z" />
 </svg>
 ),
 cases: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H2.25c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z" />
 </svg>
 ),
 multiban: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m0-10.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
 <path strokeLinecap="round" strokeLinejoin="round" d="M12 15.75h.007v.008H12v-.008z" />
 </svg>
 ),
 topics: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M20.25 8.511c.884.284 1.5 1.128 1.5 2.097v4.286c0 1.136-.847 2.1-1.98 2.193-.34.027-.68.052-1.02.072v3.091l-3-3c-1.354 0-2.694-.055-4.02-.163a2.115 2.115 0 01-.825-.242m9.345-8.334a2.126 2.126 0 00-.476-.095 48.64 48.64 0 00-8.048 0c-1.131.094-1.976 1.057-1.976 2.192v4.286c0 .837.46 1.58 1.155 1.951m9.345-8.334V6.637c0-1.621-1.152-3.026-2.76-3.235A48.455 48.455 0 0011.25 3c-2.115 0-4.198.137-6.24.402-1.608.209-2.76 1.614-2.76 3.235v6.226c0 1.621 1.152 3.026 2.76 3.235.577.075 1.157.14 1.74.194V21l4.155-4.155" />
 </svg>
 ),
 search: (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
 </svg>
 ),
};

const chevronIcon = (
 <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
 </svg>
);

interface SidebarProps {
 isOpen: boolean;
 onClose: () => void;
}

export default function Sidebar({ isOpen: sidebarOpen, onClose }: SidebarProps) {
 const { user, logout, isSuperAdmin, hasPermission } = useAuth();
 const { isDark, toggleTheme } = useTheme();
 const { currentBot, isMultiBot, botFeatures } = useBot();
 const { isOpen, toggle } = useCollapsibleSections(DEFAULT_OPEN);
 const location = useLocation();

 // Auto-close sidebar on route change (mobile)
 useEffect(() => {
 onClose();
 }, [location.pathname]);

 // Check if user has a specific permission for the current bot
 const canSee = (permission?: string): boolean => {
 if (isSuperAdmin) return true;
 if (!permission) return true;
 if (!currentBot?.id) return false;
 return hasPermission(currentBot.id, permission);
 };

 const visibleSections = sections.filter(
 (section) => section.items.some(item => canSee(item.permission))
 );

 return (
 <>
 {/* Backdrop - mobile only */}
 {sidebarOpen && (
 <div
 className="fixed inset-0 bg-black/50 backdrop-blur-sm z-40 md:hidden"
 onClick={onClose}
 />
 )}

 <aside
 className={`
 fixed inset-y-0 left-0 z-50 w-72 flex flex-col bg-[var(--color-surface-primary)]/80 backdrop-blur-xl border-r border-[var(--color-border-default)]
 transform transition-transform duration-300 ease-in-out
 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}
 md:relative md:translate-x-0 md:transition-none
 md:h-screen md:sticky md:top-0
 `}
 >
 {/* Close button - mobile only */}
 <button
 onClick={onClose}
 className="absolute top-4 right-4 p-1.5 rounded-lg text-[var(--color-text-tertiary)] hover:text-[var(--color-text-secondary)] md:hidden z-10"
 aria-label="Close menu"
 >
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
 </svg>
 </button>

 {/* Logo */}
 <div className="p-6 pb-4">
 <div className="flex items-center gap-3">
 <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[var(--gradient-from)] to-[var(--gradient-to)] flex items-center justify-center shadow-[var(--shadow-lg)]" style={{ boxShadow: `0 8px 20px -4px var(--glow-color, rgba(99,102,241,0.4))` }}>
 <svg className="w-6 h-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
 </svg>
 </div>
 <div>
 <h1 className="text-lg font-semibold text-[var(--color-text-primary)]">
 {currentBot?.lobbyName || 'Dashboard'}
 </h1>
 <p className="text-xs text-[var(--color-text-secondary)]">
 {isMultiBot ? 'Multi-Bot Dashboard' : 'Admin Dashboard'}
 </p>
 </div>
 </div>
 </div>

 {/* Bot Switcher */}
 <BotSwitcher />

 {/* Navigation */}
 <nav className="flex-1 px-3 py-2 overflow-y-auto">
 <div className="space-y-1">
 {visibleSections.map((section) => {
 const visibleItems = section.items.filter(
 (item) => {
 if (!canSee(item.permission)) return false;
 // Hide Topics tab when topics feature is disabled for current bot
 if (item.to === '/topics' && !botFeatures?.topicsEnabled) return false;
 // Hide Multiban and Bulk Announce when only one bot is connected
 if (item.to === '/multiban' && !isMultiBot) return false;
 if (item.to === '/bulk-announcements' && !isMultiBot) return false;
 return true;
 }
 );
 if (visibleItems.length === 0) return null;

 const open = isOpen(section.id);

 return (
 <div key={section.id}>
 {/* Section header */}
 {section.collapsible && section.label && (
 <button
 onClick={() => toggle(section.id)}
 className="w-full flex items-center justify-between px-3 pt-5 pb-1.5 group"
 >
 <span
 className="text-[11px] uppercase tracking-wider font-semibold transition-colors"
 style={section.sectionColor ? { color: section.sectionColor, opacity: 0.8 } : undefined}
 >
 {section.label}
 </span>
 <span
 className={`text-[var(--color-text-tertiary)] transition-transform duration-200 ${
 open ? '' : '-rotate-90'
 }`}
 >
 {chevronIcon}
 </span>
 </button>
 )}

 {/* Section items */}
 <div
 className={`grid transition-[grid-template-rows] duration-200 ease-in-out ${
 !section.collapsible || open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
 }`}
 >
 <div className="overflow-hidden">
 <ul className="space-y-0.5 py-0.5">
 {visibleItems.map((item) => (
 <li key={item.to}>
 <NavLink
 to={item.to}
 end={item.to === '/'}
 className={({ isActive }) =>
 `flex items-center gap-3 px-3 py-2 rounded-xl text-[14px] font-medium transition-all duration-200 ${
 isActive
 ? 'text-white shadow-[var(--shadow-lg)]'
 : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)]'
 }`
 }
 style={({ isActive }) =>
 isActive && section.sectionColor
 ? { backgroundColor: section.sectionColor, boxShadow: `0 4px 20px ${section.sectionColor}50, 0 0 0 1px ${section.sectionColor}30` }
 : undefined
 }
 >
 {icons[item.icon]}
 <span>{item.label}</span>
 </NavLink>
 </li>
 ))}
 </ul>
 </div>
 </div>
 </div>
 );
 })}
 </div>
 </nav>

 {/* Bottom section */}
 <div className="p-4 space-y-3 border-t border-[var(--color-border-default)]">
 {/* Theme toggle */}
 <button
 onClick={toggleTheme}
 className="w-full flex items-center gap-3 px-4 py-2.5 text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-all duration-200"
 >
 {isDark ? (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z" />
 </svg>
 ) : (
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M21.752 15.002A9.718 9.718 0 0118 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 003 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 009.002-5.998z" />
 </svg>
 )}
 <span className="text-[15px] font-medium">{isDark ? 'Light Mode' : 'Dark Mode'}</span>
 </button>

 {/* User card */}
 <div className="bg-[var(--color-surface-tertiary)]/50 rounded-xl p-3">
 <div className="flex items-center gap-3">
 <div className="w-10 h-10 rounded-full bg-gradient-to-br from-purple-500 to-pink-500 flex items-center justify-center text-white font-semibold text-sm shadow-[var(--shadow-lg)]">
 {user?.displayName?.[0]?.toUpperCase() || user?.username?.[0]?.toUpperCase() || '?'}
 </div>
 <div className="flex-1 min-w-0">
 <p className="text-sm font-semibold text-[var(--color-text-primary)] truncate">
 {user?.displayName || user?.username}
 </p>
 <p className="text-xs text-[var(--color-text-secondary)] capitalize">{isSuperAdmin ? 'Super Admin' : 'Dashboard Admin'}</p>
 </div>
 </div>
 <div className="mt-3 flex gap-2">
 <NavLink
 to="/account"
 className={({ isActive }) =>
 `flex-1 px-3 py-2 text-sm font-medium text-center rounded-lg transition-colors ${
 isActive
 ? 'bg-[var(--color-accent)]/15 text-[var(--color-accent)]'
 : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)]'
 }`
 }
 >
 Settings
 </NavLink>
 <button
 onClick={logout}
 className="flex-1 px-3 py-2 text-sm font-medium text-red-400 hover:bg-red-500/10 rounded-lg transition-colors"
 >
 Sign Out
 </button>
 </div>
 </div>
 </div>
 </aside>
 </>
 );
}

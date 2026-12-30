// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { useBot } from '../context/BotContext';
import { PageHeader, Card, Button, Badge, Input, Modal } from '../components/ui';
import {
 getAdmins,
 addAdmin,
 updateAdmin,
 deactivateAdmin,
 deleteAdminPermanently,
 updateAdminPermissions,
 resetAdminPassword,
 getPermissionDefinitions,
 type DashboardAdmin,
 type PermissionDefinition,
} from '../api/adminApi';

export default function AdminManagementPage() {
 const { isSuperAdmin } = useAuth();
 const { bots } = useBot();
 const queryClient = useQueryClient();

 const [showAddModal, setShowAddModal] = useState(false);
 const [showPermModal, setShowPermModal] = useState(false);
 const [selectedAdmin, setSelectedAdmin] = useState<DashboardAdmin | null>(null);
 const [addTelegramId, setAddTelegramId] = useState('');
 const [addDisplayName, setAddDisplayName] = useState('');
 const [error, setError] = useState('');
 const [deleteConfirmId, setDeleteConfirmId] = useState<number | null>(null);

 // Fetch admins
 const { data, isLoading } = useQuery({
 queryKey: ['admins'],
 queryFn: getAdmins,
 });

 // Fetch permission definitions
 const { data: permData } = useQuery({
 queryKey: ['permissions'],
 queryFn: getPermissionDefinitions,
 });

 const addMutation = useMutation({
 mutationFn: () => addAdmin(parseInt(addTelegramId), addDisplayName || `Admin ${addTelegramId}`),
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['admins'] });
 setShowAddModal(false);
 setAddTelegramId('');
 setAddDisplayName('');
 setError('');
 },
 onError: (err: any) => setError(err.response?.data?.error || 'Failed to add admin'),
 });

 const toggleActiveMutation = useMutation({
 mutationFn: async ({ id, isActive }: { id: number; isActive: boolean }) => {
 if (isActive) return deactivateAdmin(id);
 return updateAdmin(id, { isActive: true });
 },
 onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admins'] }),
 });

 const resetPasswordMutation = useMutation({
 mutationFn: (id: number) => resetAdminPassword(id),
 onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admins'] }),
 });

 const deleteMutation = useMutation({
 mutationFn: (id: number) => deleteAdminPermanently(id),
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['admins'] });
 setDeleteConfirmId(null);
 },
 });

 const permMutation = useMutation({
 mutationFn: ({ id, botPermissions }: { id: number; botPermissions: { botId: string; permissions: string[] }[] }) =>
 updateAdminPermissions(id, botPermissions),
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['admins'] });
 setShowPermModal(false);
 },
 });

 // Permission editor state
 const [editPerms, setEditPerms] = useState<Record<string, string[]>>({});

 const openPermEditor = (admin: DashboardAdmin) => {
 setSelectedAdmin(admin);
 const perms: Record<string, string[]> = {};
 for (const bp of admin.botPermissions) {
 perms[bp.botId] = [...bp.permissions];
 }
 setEditPerms(perms);
 setShowPermModal(true);
 };

 const togglePerm = (botId: string, perm: string) => {
 setEditPerms((prev) => {
 const current = prev[botId] || [];
 const updated = current.includes(perm)
 ? current.filter((p) => p !== perm)
 : [...current, perm];
 return { ...prev, [botId]: updated };
 });
 };

 const toggleAllPermsForBot = (botId: string, allPerms: string[]) => {
 setEditPerms((prev) => {
 const current = prev[botId] || [];
 const allSelected = allPerms.every((p) => current.includes(p));
 return { ...prev, [botId]: allSelected ? [] : [...allPerms] };
 });
 };

 const savePermissions = () => {
 if (!selectedAdmin) return;
 const botPermissions = Object.entries(editPerms)
 .filter(([, perms]) => perms.length > 0)
 .map(([botId, permissions]) => ({ botId, permissions }));
 permMutation.mutate({ id: selectedAdmin._id, botPermissions });
 };

 if (!isSuperAdmin) {
 return (
 <div className="space-y-6">
 <PageHeader title="Admin Management" accentColor="var(--color-section-admin)" />
 <Card>
 <p className="text-center text-[var(--color-text-secondary)]">
 Only super-admins can manage dashboard administrators.
 </p>
 </Card>
 </div>
 );
 }

 const admins = data?.admins || [];
 const permissions = permData?.permissions || [];
 const permsByCategory = permissions.reduce<Record<string, PermissionDefinition[]>>((acc, p) => {
 if (!acc[p.category]) acc[p.category] = [];
 acc[p.category].push(p);
 return acc;
 }, {});
 const categoryLabels: Record<string, string> = permData?.categories || {};

 return (
 <div className="space-y-6">
 <PageHeader
 title="Admin Management"
 description="Manage dashboard administrators and their bot permissions"
 accentColor="var(--color-section-admin)"
 actions={
 <Button onClick={() => setShowAddModal(true)} variant="primary">
 Add Admin
 </Button>
 }
 />

 {/* Admin List */}
 <Card padding="none">
 {isLoading ? (
 <div className="p-12 text-center">
 <div className="spinner mx-auto" />
 </div>
 ) : admins.length === 0 ? (
 <div className="p-12 text-center">
 <p className="text-[var(--color-text-secondary)]">No administrators configured yet.</p>
 </div>
 ) : (
 <div className="divide-y divide-[var(--color-border-default)]">
 {admins.map((admin) => (
 <div key={admin._id} className="p-4 md:p-6 flex flex-col sm:flex-row sm:items-center gap-4">
 {/* Avatar + Info */}
 <div className="flex items-center gap-4 flex-1 min-w-0">
 <div className="w-12 h-12 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-white font-bold text-lg shrink-0">
 {admin.displayName?.[0]?.toUpperCase() || '?'}
 </div>
 <div className="min-w-0">
 <div className="flex items-center gap-2 flex-wrap">
 <p className="font-semibold text-[15px] text-[var(--color-text-primary)]">
 {admin.displayName}
 </p>
 {admin.isSuperAdmin && <Badge variant="warning">Super Admin</Badge>}
 {!admin.isActive && <Badge variant="danger">Inactive</Badge>}
 {admin.isActive && !admin.isSuperAdmin && <Badge variant="success" dot>Active</Badge>}
 </div>
 <p className="text-[13px] text-[var(--color-text-tertiary)]">
 @{admin.username} · ID: {admin._id}
 </p>
 <p className="text-[12px] text-[var(--color-text-tertiary)] mt-0.5">
 {admin.botPermissions.length} bot{admin.botPermissions.length !== 1 ? 's' : ''} assigned
 {admin.lastLoginAt
 ? ` · Last login: ${new Date(admin.lastLoginAt).toLocaleDateString()}`
 : ' · Never logged in'}
 </p>
 </div>
 </div>

 {/* Actions */}
 <div className="flex items-center gap-2 shrink-0">
 <Button variant="secondary" size="sm" onClick={() => openPermEditor(admin)}>
 Permissions
 </Button>
 {!admin.isSuperAdmin && (
 <>
 <Button
 variant="ghost"
 size="sm"
 onClick={() => resetPasswordMutation.mutate(admin._id)}
 isLoading={resetPasswordMutation.isPending}
 >
 Reset Password
 </Button>
 <Button
 variant={admin.isActive ? 'danger' : 'success'}
 size="sm"
 onClick={() => toggleActiveMutation.mutate({ id: admin._id, isActive: admin.isActive })}
 isLoading={toggleActiveMutation.isPending}
 >
 {admin.isActive ? 'Deactivate' : 'Activate'}
 </Button>
 {deleteConfirmId === admin._id ? (
 <div className="flex items-center gap-1.5">
 <Button
 variant="danger"
 size="sm"
 onClick={() => deleteMutation.mutate(admin._id)}
 isLoading={deleteMutation.isPending}
 >
 Confirm
 </Button>
 <Button
 variant="secondary"
 size="sm"
 onClick={() => setDeleteConfirmId(null)}
 >
 No
 </Button>
 </div>
 ) : (
 <Button
 variant="ghost"
 size="sm"
 onClick={() => setDeleteConfirmId(admin._id)}
 className="!text-red-500 hover:!bg-red-500/10"
 >
 Delete
 </Button>
 )}
 </>
 )}
 </div>
 </div>
 ))}
 </div>
 )}
 </Card>

 {/* Add Admin Modal */}
 <Modal isOpen={showAddModal} onClose={() => { setShowAddModal(false); setError(''); }} title="Add Administrator" size="sm">
 <div className="space-y-4">
 {error && (
 <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-3">
 <p className="text-red-400 text-[14px]">{error}</p>
 </div>
 )}
 <Input
 label="Telegram ID"
 value={addTelegramId}
 onChange={(e) => setAddTelegramId(e.target.value)}
 placeholder="Enter Telegram ID"
 />
 <Input
 label="Display Name"
 value={addDisplayName}
 onChange={(e) => setAddDisplayName(e.target.value)}
 placeholder="e.g. John (optional)"
 />
 <p className="text-[13px] text-[var(--color-text-tertiary)]">
 The admin will need to complete OTP verification and set their username/password on first login.
 </p>
 </div>
 <div className="flex justify-end gap-3 mt-6">
 <Button variant="secondary" onClick={() => { setShowAddModal(false); setError(''); }}>Cancel</Button>
 <Button variant="primary" onClick={() => addMutation.mutate()} isLoading={addMutation.isPending}>
 Add Admin
 </Button>
 </div>
 </Modal>

 {/* Permissions Editor Modal */}
 <Modal
 isOpen={showPermModal}
 onClose={() => setShowPermModal(false)}
 title={`Permissions: ${selectedAdmin?.displayName}`}
 size="xl"
 >
 {selectedAdmin && (
 <div className="space-y-6">
 {(bots || []).map((bot) => {
 const botPerms = editPerms[bot.id] || [];
 const allNonSuperPerms = permissions.filter((p) => p.category !== 'super').map((p) => p.key);
 const allSelected = allNonSuperPerms.every((p) => botPerms.includes(p));

 return (
 <Card key={bot.id} accent="admin" padding="sm">
 <div className="flex items-center justify-between mb-3">
 <div>
 <p className="font-semibold text-[15px] text-[var(--color-text-primary)]">
 {bot.lobbyName || bot.name}
 </p>
 <p className="text-[12px] text-[var(--color-text-tertiary)]">
 {botPerms.length} permission{botPerms.length !== 1 ? 's' : ''} granted
 </p>
 </div>
 <Button
 variant={allSelected ? 'secondary' : 'primary'}
 size="sm"
 onClick={() => toggleAllPermsForBot(bot.id, allNonSuperPerms)}
 >
 {allSelected ? 'Remove All' : 'Grant All'}
 </Button>
 </div>

 {Object.entries(permsByCategory)
 .filter(([cat]) => cat !== 'super')
 .map(([cat, catPerms]) => (
 <div key={cat} className="mb-3">
 <p className="text-[11px] uppercase tracking-wider font-semibold text-[var(--color-text-tertiary)] mb-1.5">
 {categoryLabels[cat] || cat}
 </p>
 <div className="flex flex-wrap gap-2">
 {catPerms.map((perm) => {
 const isGranted = botPerms.includes(perm.key);
 return (
 <button
 key={perm.key}
 onClick={() => togglePerm(bot.id, perm.key)}
 className={`px-3 py-1.5 rounded-lg text-[13px] font-medium transition-all ${
 isGranted
 ? 'bg-indigo-500/15 text-indigo-400 border border-indigo-500/30'
 : 'bg-[var(--color-surface-tertiary)] text-[var(--color-text-tertiary)] border border-transparent hover:border-[var(--color-border-strong)]'
 }`}
 title={perm.description}
 >
 {perm.label}
 </button>
 );
 })}
 </div>
 </div>
 ))}
 </Card>
 );
 })}
 </div>
 )}
 <div className="flex justify-end gap-3 mt-6">
 <Button variant="secondary" onClick={() => setShowPermModal(false)}>Cancel</Button>
 <Button variant="primary" onClick={savePermissions} isLoading={permMutation.isPending}>
 Save Permissions
 </Button>
 </div>
 </Modal>
 </div>
 );
}

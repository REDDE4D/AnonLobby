// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { getRoles, deleteRole } from '../api/roleClient';
import { useAuth } from '../context/AuthContext';
import { Navigate } from 'react-router-dom';
import type { Role } from '../types';
import RoleEditor from '../components/roles/RoleEditor';
import { PageHeader, Card, Button, Badge } from '../components/ui';

export default function RolesPage() {
 const { isAdmin } = useAuth();
 const queryClient = useQueryClient();
 const [showEditor, setShowEditor] = useState(false);
 const [editingRole, setEditingRole] = useState<Role | null>(null);
 const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null);

 const { data, isLoading, error } = useQuery({
 queryKey: ['roles'],
 queryFn: getRoles,
 });

 const deleteMutation = useMutation({
 mutationFn: deleteRole,
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['roles'] });
 setDeleteConfirm(null);
 },
 });

 if (!isAdmin) {
 return <Navigate to="/dashboard" replace />;
 }

 const roles = data?.roles || [];
 const sortedRoles = [...roles].sort((a, b) => b.hierarchy_level - a.hierarchy_level);

 const handleEdit = (role: Role) => {
 setEditingRole(role);
 setShowEditor(true);
 };

 const handleCreate = () => {
 setEditingRole(null);
 setShowEditor(true);
 };

 const handleEditorClose = () => {
 setShowEditor(false);
 setEditingRole(null);
 };

 const handleEditorSaved = () => {
 queryClient.invalidateQueries({ queryKey: ['roles'] });
 setShowEditor(false);
 setEditingRole(null);
 };

 if (isLoading) {
 return (
 <div className="space-y-6">
 <PageHeader title="Roles" accentColor="var(--color-section-admin)" />
 <div className="animate-pulse space-y-4">
 {[1, 2, 3].map((i) => (
 <div key={i} className="h-16 bg-[var(--color-surface-tertiary)] rounded-2xl" />
 ))}
 </div>
 </div>
 );
 }

 if (error) {
 return (
 <div className="space-y-6">
 <PageHeader title="Roles" accentColor="var(--color-section-admin)" />
 <Card className="text-center">
 <p className="text-[15px] text-red-400">Failed to load roles. Please try again.</p>
 </Card>
 </div>
 );
 }

 return (
 <div className="space-y-6">
 {/* Header */}
 <PageHeader
 title="Roles"
 description={`${roles.length} role${roles.length !== 1 ? 's' : ''} configured`}
 accentColor="var(--color-section-admin)"
 actions={
 <Button
 onClick={handleCreate}
 icon={
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
 </svg>
 }
 >
 Create Role
 </Button>
 }
 />

 {/* Roles Table */}
 {sortedRoles.length === 0 ? (
 <Card className="text-center" padding="lg">
 <div className="w-16 h-16 bg-[var(--color-surface-tertiary)] rounded-2xl flex items-center justify-center mx-auto mb-4">
 <svg className="w-8 h-8 text-[var(--color-text-tertiary)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z" />
 </svg>
 </div>
 <p className="text-[15px] text-[var(--color-text-secondary)]">No roles configured yet</p>
 <p className="text-[13px] text-[var(--color-text-tertiary)] mt-1">Create your first custom role to get started</p>
 </Card>
 ) : (
 <Card padding="none" className="overflow-hidden">
 {/* Desktop table */}
 <div className="hidden md:block overflow-x-auto">
 <table className="w-full">
 <thead>
 <tr className="border-b border-[var(--color-border-default)]">
 <th className="text-left px-5 py-3.5 text-[11px] font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Name</th>
 <th className="text-left px-5 py-3.5 text-[11px] font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Display Tag</th>
 <th className="text-center px-5 py-3.5 text-[11px] font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Hierarchy</th>
 <th className="text-center px-5 py-3.5 text-[11px] font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Priority</th>
 <th className="text-center px-5 py-3.5 text-[11px] font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Users</th>
 <th className="text-center px-5 py-3.5 text-[11px] font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">System</th>
 <th className="text-right px-5 py-3.5 text-[11px] font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Actions</th>
 </tr>
 </thead>
 <tbody>
 {sortedRoles.map((role) => (
 <tr
 key={role.id}
 className="border-b border-black/[0.02] border-white/[0.04] last:border-0 hover:bg-[var(--color-surface-secondary)]/50 transition-colors"
 >
 <td className="px-5 py-4">
 <div className="flex items-center gap-2.5">
 {role.emoji && <span className="text-lg">{role.emoji}</span>}
 {role.color && (
 <span
 className="w-3 h-3 rounded-full shrink-0"
 style={{ backgroundColor: role.color }}
 />
 )}
 <span className="text-[15px] font-medium text-[var(--color-text-primary)]">{role.name}</span>
 </div>
 </td>
 <td className="px-5 py-4">
 {role.display_tag ? (
 <span className="px-2.5 py-1 text-[13px] font-medium rounded-lg bg-[var(--color-surface-tertiary)] text-[var(--color-text-primary)]">
 {role.display_tag}
 </span>
 ) : (
 <span className="text-[13px] text-[var(--color-text-tertiary)]">--</span>
 )}
 </td>
 <td className="px-5 py-4 text-center">
 <span className="text-[14px] font-mono text-[var(--color-text-primary)]">{role.hierarchy_level}</span>
 </td>
 <td className="px-5 py-4 text-center">
 <span className="text-[14px] font-mono text-[var(--color-text-primary)]">{role.relay_priority}</span>
 </td>
 <td className="px-5 py-4 text-center">
 <span className="text-[14px] text-[var(--color-text-primary)]">{role.userCount ?? 0}</span>
 </td>
 <td className="px-5 py-4 text-center">
 {role.is_system ? (
 <Badge variant="warning">System</Badge>
 ) : (
 <span className="text-[13px] text-[var(--color-text-tertiary)]">Custom</span>
 )}
 </td>
 <td className="px-5 py-4">
 <div className="flex items-center justify-end gap-1.5">
 {/* Edit */}
 <button
 onClick={() => handleEdit(role)}
 className="p-1.5 text-[var(--color-text-tertiary)] hover:text-blue-500 rounded-lg hover:bg-blue-500/10 transition-colors"
 title="Edit"
 >
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
 </svg>
 </button>

 {/* Delete */}
 {deleteConfirm === role.id ? (
 <div className="flex items-center gap-1">
 <button
 onClick={() => deleteMutation.mutate(role.id)}
 disabled={deleteMutation.isPending}
 className="px-2 py-1 text-[12px] font-medium text-red-600 bg-red-500/10 rounded-lg hover:bg-red-500/20 transition-colors"
 >
 Confirm
 </button>
 <button
 onClick={() => setDeleteConfirm(null)}
 className="px-2 py-1 text-[12px] font-medium text-[var(--color-text-secondary)] bg-[var(--color-surface-secondary)] rounded-lg hover:bg-[var(--color-surface-tertiary)] transition-colors"
 >
 Cancel
 </button>
 </div>
 ) : (
 <button
 onClick={() => setDeleteConfirm(role.id)}
 disabled={role.is_system}
 className="p-1.5 text-[var(--color-text-tertiary)] hover:text-red-500 rounded-lg hover:bg-red-500/10 transition-colors disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:text-[var(--color-text-tertiary)] disabled:hover:bg-transparent"
 title={role.is_system ? 'System roles cannot be deleted' : 'Delete'}
 >
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
 </svg>
 </button>
 )}
 </div>
 </td>
 </tr>
 ))}
 </tbody>
 </table>
 </div>

 {/* Mobile cards */}
 <div className="md:hidden divide-y divide-black/[0.04] divide-white/[0.08]">
 {sortedRoles.map((role) => (
 <div key={role.id} className="p-4 space-y-3">
 <div className="flex items-center justify-between">
 <div className="flex items-center gap-2">
 {role.emoji && <span className="text-lg">{role.emoji}</span>}
 {role.color && (
 <span
 className="w-3 h-3 rounded-full shrink-0"
 style={{ backgroundColor: role.color }}
 />
 )}
 <span className="text-[15px] font-medium text-[var(--color-text-primary)]">{role.name}</span>
 {role.is_system && (
 <Badge variant="warning">System</Badge>
 )}
 </div>
 <div className="flex items-center gap-1.5">
 <button
 onClick={() => handleEdit(role)}
 className="p-1.5 text-[var(--color-text-tertiary)] hover:text-blue-500 rounded-lg hover:bg-blue-500/10 transition-colors"
 >
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
 </svg>
 </button>
 {!role.is_system && (
 deleteConfirm === role.id ? (
 <div className="flex items-center gap-1">
 <button
 onClick={() => deleteMutation.mutate(role.id)}
 disabled={deleteMutation.isPending}
 className="px-2 py-1 text-[12px] font-medium text-red-600 bg-red-500/10 rounded-lg"
 >
 Confirm
 </button>
 <button
 onClick={() => setDeleteConfirm(null)}
 className="px-2 py-1 text-[12px] font-medium text-[var(--color-text-secondary)] bg-[var(--color-surface-secondary)] rounded-lg"
 >
 Cancel
 </button>
 </div>
 ) : (
 <button
 onClick={() => setDeleteConfirm(role.id)}
 className="p-1.5 text-[var(--color-text-tertiary)] hover:text-red-500 rounded-lg hover:bg-red-500/10 transition-colors"
 >
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
 </svg>
 </button>
 )
 )}
 </div>
 </div>
 <div className="grid grid-cols-2 gap-2 text-[13px]">
 <div>
 <span className="text-[var(--color-text-tertiary)]">Tag: </span>
 <span className="text-[var(--color-text-primary)]">{role.display_tag || '--'}</span>
 </div>
 <div>
 <span className="text-[var(--color-text-tertiary)]">Users: </span>
 <span className="text-[var(--color-text-primary)]">{role.userCount ?? 0}</span>
 </div>
 <div>
 <span className="text-[var(--color-text-tertiary)]">Hierarchy: </span>
 <span className="font-mono text-[var(--color-text-primary)]">{role.hierarchy_level}</span>
 </div>
 <div>
 <span className="text-[var(--color-text-tertiary)]">Priority: </span>
 <span className="font-mono text-[var(--color-text-primary)]">{role.relay_priority}</span>
 </div>
 </div>
 </div>
 ))}
 </div>
 </Card>
 )}

 {/* Role Editor Modal */}
 {showEditor && (
 <RoleEditor
 role={editingRole}
 onClose={handleEditorClose}
 onSaved={handleEditorSaved}
 />
 )}
 </div>
 );
}

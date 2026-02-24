import { useState, useEffect } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { createRole, updateRole, getPermissionGroups } from '../../api/roleClient';
import type { Role, PermissionGroup } from '../../types';
import EmojiPicker from './EmojiPicker';

interface RoleEditorProps {
  role: Role | null; // null = create mode
  onClose: () => void;
  onSaved: () => void;
}

const DEFAULT_FORM: FormState = {
  name: '',
  display_tag: '',
  emoji: '',
  color: '',
  hierarchy_level: 0,
  relay_priority: 100,
  permissions: {},
  can_post_links: false,
  can_post_usernames: false,
  bypass_maintenance: false,
  bypass_content_restrictions: false,
  bypass_weekly_quota: false,
  bypass_initial_quota: false,
  protect_content_exempt: false,
};

interface FormState {
  name: string;
  display_tag: string;
  emoji: string;
  color: string;
  hierarchy_level: number;
  relay_priority: number;
  permissions: Record<string, boolean>;
  can_post_links: boolean;
  can_post_usernames: boolean;
  bypass_maintenance: boolean;
  bypass_content_restrictions: boolean;
  bypass_weekly_quota: boolean;
  bypass_initial_quota: boolean;
  protect_content_exempt: boolean;
}

export default function RoleEditor({ role, onClose, onSaved }: RoleEditorProps) {
  const isEditing = role !== null;

  const [form, setForm] = useState<FormState>(() => {
    if (role) {
      return {
        name: role.name,
        display_tag: role.display_tag || '',
        emoji: role.emoji || '',
        color: role.color || '',
        hierarchy_level: role.hierarchy_level,
        relay_priority: role.relay_priority,
        permissions: { ...role.permissions },
        can_post_links: role.can_post_links,
        can_post_usernames: role.can_post_usernames,
        bypass_maintenance: role.bypass_maintenance,
        bypass_content_restrictions: role.bypass_content_restrictions,
        bypass_weekly_quota: role.bypass_weekly_quota,
        bypass_initial_quota: role.bypass_initial_quota,
        protect_content_exempt: role.protect_content_exempt,
      };
    }
    return { ...DEFAULT_FORM };
  });

  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const { data: permData } = useQuery({
    queryKey: ['permission-groups'],
    queryFn: getPermissionGroups,
  });

  const permissionGroups: Record<string, PermissionGroup> = permData?.permissionGroups || {};

  const createMutation = useMutation({
    mutationFn: createRole,
    onSuccess: () => {
      onSaved();
    },
    onError: (err: any) => {
      setErrorMessage(err.response?.data?.error || 'Failed to create role');
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: Partial<Role> }) => updateRole(id, data),
    onSuccess: () => {
      onSaved();
    },
    onError: (err: any) => {
      setErrorMessage(err.response?.data?.error || 'Failed to update role');
    },
  });

  const isPending = createMutation.isPending || updateMutation.isPending;

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const payload: Partial<Role> = {
      name: form.name,
      display_tag: form.display_tag || null,
      emoji: form.emoji || null,
      color: form.color || null,
      hierarchy_level: form.hierarchy_level,
      relay_priority: form.relay_priority,
      permissions: form.permissions,
      can_post_links: form.can_post_links,
      can_post_usernames: form.can_post_usernames,
      bypass_maintenance: form.bypass_maintenance,
      bypass_content_restrictions: form.bypass_content_restrictions,
      bypass_weekly_quota: form.bypass_weekly_quota,
      bypass_initial_quota: form.bypass_initial_quota,
      protect_content_exempt: form.protect_content_exempt,
    };

    if (isEditing && role) {
      updateMutation.mutate({ id: role.id, data: payload });
    } else {
      createMutation.mutate(payload);
    }
  };

  const togglePermission = (perm: string) => {
    setForm((prev) => ({
      ...prev,
      permissions: {
        ...prev.permissions,
        [perm]: !prev.permissions[perm],
      },
    }));
  };

  const toggleGroupAll = (groupKey: string) => {
    const group = permissionGroups[groupKey];
    if (!group) return;
    const allEnabled = group.permissions.every((p) => form.permissions[p]);
    const updatedPerms = { ...form.permissions };
    for (const p of group.permissions) {
      updatedPerms[p] = !allEnabled;
    }
    setForm((prev) => ({ ...prev, permissions: updatedPerms }));
  };

  const formatPermissionName = (perm: string): string => {
    return perm
      .split('_')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  };

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-start justify-center z-50 overflow-y-auto py-8">
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-2xl max-w-2xl w-full mx-4 my-auto">
        {/* Header */}
        <div className="px-6 py-5 border-b border-black/[0.04] dark:border-white/[0.08]">
          <div className="flex items-center justify-between">
            <h3 className="text-[20px] font-semibold text-gray-900 dark:text-white">
              {isEditing ? 'Edit Role' : 'Create Role'}
            </h3>
            <button
              onClick={onClose}
              className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
          {isEditing && role?.is_system && (
            <p className="text-[13px] text-amber-600 dark:text-amber-400 mt-2">
              System role: name cannot be changed, but permissions are editable.
            </p>
          )}
        </div>

        <form onSubmit={handleSubmit} className="px-6 py-5 space-y-6 max-h-[calc(100vh-12rem)] overflow-y-auto">
          {/* Error message */}
          {errorMessage && (
            <div className="p-3 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 rounded-xl">
              <p className="text-[13px] text-red-600 dark:text-red-400">{errorMessage}</p>
            </div>
          )}

          {/* Basic Info */}
          <SectionHeader title="Basic Info" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[13px] text-gray-500 dark:text-gray-400 mb-2">Name</label>
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                disabled={isEditing && role?.is_system}
                required
                placeholder="e.g., vip_member"
                className="w-full px-4 py-2.5 border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] text-[15px] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40 disabled:opacity-50 disabled:cursor-not-allowed"
              />
              <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-1">Lowercase, letters/numbers/underscores</p>
            </div>
            <div>
              <label className="block text-[13px] text-gray-500 dark:text-gray-400 mb-2">Display Tag</label>
              <input
                type="text"
                value={form.display_tag}
                onChange={(e) => setForm((prev) => ({ ...prev, display_tag: e.target.value }))}
                placeholder="e.g., VIP"
                className="w-full px-4 py-2.5 border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] text-[15px] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
              <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-1">Shown next to alias in relayed messages</p>
            </div>
            <div>
              <label className="block text-[13px] text-gray-500 dark:text-gray-400 mb-2">Emoji</label>
              <EmojiPicker
                value={form.emoji}
                onChange={(emoji) => setForm((prev) => ({ ...prev, emoji }))}
              />
            </div>
            <div>
              <label className="block text-[13px] text-gray-500 dark:text-gray-400 mb-2">Color</label>
              <div className="flex gap-2">
                <input
                  type="color"
                  value={form.color || '#3b82f6'}
                  onChange={(e) => setForm((prev) => ({ ...prev, color: e.target.value }))}
                  className="w-12 h-[42px] border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] cursor-pointer"
                />
                <input
                  type="text"
                  value={form.color}
                  onChange={(e) => setForm((prev) => ({ ...prev, color: e.target.value }))}
                  placeholder="#3b82f6"
                  className="flex-1 px-4 py-2.5 border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] text-[15px] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
                {form.color && (
                  <button
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, color: '' }))}
                    className="px-3 py-2.5 text-[13px] text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 border border-black/[0.08] dark:border-white/[0.12] rounded-xl hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
            <div>
              <label className="block text-[13px] text-gray-500 dark:text-gray-400 mb-2">Hierarchy Level</label>
              <input
                type="number"
                value={form.hierarchy_level}
                onChange={(e) => setForm((prev) => ({ ...prev, hierarchy_level: parseInt(e.target.value) || 0 }))}
                className="w-full px-4 py-2.5 border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] text-[15px] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
              <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-1">Higher = more authority (admin=100, mod=50, user=0)</p>
            </div>
            <div>
              <label className="block text-[13px] text-gray-500 dark:text-gray-400 mb-2">Relay Priority</label>
              <input
                type="number"
                value={form.relay_priority}
                onChange={(e) => setForm((prev) => ({ ...prev, relay_priority: parseInt(e.target.value) || 0 }))}
                className="w-full px-4 py-2.5 border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] text-[15px] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
              <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-1">Lower = relayed first (default: 100)</p>
            </div>
          </div>

          {/* Permissions */}
          <SectionHeader title="Permissions" />
          {Object.keys(permissionGroups).length === 0 ? (
            <div className="p-4 bg-gray-50 dark:bg-white/[0.04] rounded-xl">
              <p className="text-[13px] text-gray-400 dark:text-gray-500">Loading permissions...</p>
            </div>
          ) : (
            <div className="space-y-4">
              {Object.entries(permissionGroups).map(([groupKey, group]) => {
                const enabledCount = group.permissions.filter((p) => form.permissions[p]).length;
                const allEnabled = enabledCount === group.permissions.length;

                return (
                  <div
                    key={groupKey}
                    className="bg-gray-50 dark:bg-white/[0.04] rounded-xl p-4"
                  >
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-2">
                        <h4 className="text-[14px] font-medium text-gray-900 dark:text-white">{group.label}</h4>
                        <span className="text-[11px] text-gray-400 dark:text-gray-500">
                          {enabledCount}/{group.permissions.length}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleGroupAll(groupKey)}
                        className="text-[12px] font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 transition-colors"
                      >
                        {allEnabled ? 'Deselect All' : 'Select All'}
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {group.permissions.map((perm) => (
                        <label
                          key={perm}
                          className="flex items-center gap-2.5 py-1.5 px-2 rounded-lg hover:bg-white/60 dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={!!form.permissions[perm]}
                            onChange={() => togglePermission(perm)}
                            className="w-4 h-4 rounded border-gray-300 dark:border-gray-600 text-blue-600 focus:ring-blue-500/40 bg-white dark:bg-[#2c2c2e]"
                          />
                          <span className="text-[13px] text-gray-700 dark:text-gray-300">
                            {formatPermissionName(perm)}
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Relay Privileges */}
          <SectionHeader title="Relay Privileges" />
          <div className="bg-gray-50 dark:bg-white/[0.04] rounded-xl p-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <ToggleItem
                label="Can Post Links"
                description="Allow posting URLs in messages"
                checked={form.can_post_links}
                onChange={(v) => setForm((prev) => ({ ...prev, can_post_links: v }))}
              />
              <ToggleItem
                label="Can Post Usernames"
                description="Allow posting @usernames"
                checked={form.can_post_usernames}
                onChange={(v) => setForm((prev) => ({ ...prev, can_post_usernames: v }))}
              />
              <ToggleItem
                label="Bypass Maintenance"
                description="Can post during maintenance mode"
                checked={form.bypass_maintenance}
                onChange={(v) => setForm((prev) => ({ ...prev, bypass_maintenance: v }))}
              />
              <ToggleItem
                label="Bypass Content Restrictions"
                description="Skip content filtering"
                checked={form.bypass_content_restrictions}
                onChange={(v) => setForm((prev) => ({ ...prev, bypass_content_restrictions: v }))}
              />
            </div>
          </div>

          {/* Quota Exemptions */}
          <SectionHeader title="Quota Exemptions" />
          <div className="bg-gray-50 dark:bg-white/[0.04] rounded-xl p-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <ToggleItem
                label="Bypass Weekly Quota"
                description="Exempt from weekly media requirement"
                checked={form.bypass_weekly_quota}
                onChange={(v) => setForm((prev) => ({ ...prev, bypass_weekly_quota: v }))}
              />
              <ToggleItem
                label="Bypass Initial Quota"
                description="Exempt from onboarding requirement"
                checked={form.bypass_initial_quota}
                onChange={(v) => setForm((prev) => ({ ...prev, bypass_initial_quota: v }))}
              />
            </div>
          </div>

          {/* Content Protection */}
          <SectionHeader title="Content Protection" />
          <div className="bg-gray-50 dark:bg-white/[0.04] rounded-xl p-4">
            <ToggleItem
              label="Protect Content Exempt"
              description="Messages from this role are not forwarding-protected"
              checked={form.protect_content_exempt}
              onChange={(v) => setForm((prev) => ({ ...prev, protect_content_exempt: v }))}
            />
          </div>
        </form>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-black/[0.04] dark:border-white/[0.08] flex gap-3 justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 text-[15px] font-medium text-gray-600 dark:text-gray-300 hover:bg-black/5 dark:hover:bg-white/10 rounded-xl transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={isPending || !form.name}
            className="px-5 py-2.5 text-[15px] font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-colors disabled:opacity-50"
          >
            {isPending ? 'Saving...' : isEditing ? 'Save Changes' : 'Create Role'}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Section header component
 */
function SectionHeader({ title }: { title: string }) {
  return (
    <div className="flex items-center gap-3">
      <h4 className="text-[11px] font-semibold text-gray-400 dark:text-gray-500 uppercase tracking-wider">{title}</h4>
      <div className="flex-1 h-px bg-black/[0.04] dark:bg-white/[0.06]" />
    </div>
  );
}

/**
 * Toggle item component for boolean settings
 */
function ToggleItem({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-3 py-2 px-2 rounded-lg hover:bg-white/60 dark:hover:bg-white/[0.04] transition-colors cursor-pointer">
      <div className="pt-0.5">
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          onClick={() => onChange(!checked)}
          className={`relative w-9 h-5 rounded-full transition-colors duration-200 ${
            checked ? 'bg-blue-600' : 'bg-gray-300 dark:bg-gray-600'
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform duration-200 ${
              checked ? 'translate-x-4' : 'translate-x-0'
            }`}
          />
        </button>
      </div>
      <div>
        <p className="text-[13px] font-medium text-gray-900 dark:text-white">{label}</p>
        <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5">{description}</p>
      </div>
    </label>
  );
}

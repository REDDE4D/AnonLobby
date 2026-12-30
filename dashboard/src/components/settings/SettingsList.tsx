// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { RestartPill } from './RestartPill';
import { FederationBadge } from './FederationBadge';
import { SecretReveal } from './SecretReveal';
import SettingEditor from './SettingEditor';
import { findCategoryById } from '../../utils/taxonomy';
import { getSettingMeta } from '../../utils/settingsMeta';
import type { Setting } from '../../types';

interface SettingsListProps {
  settings: Setting[];
  categoryId: string;
  search: string;
  onSave: (key: string, value: any) => void;
  isSaving: boolean;
}

export function SettingsList({ settings, categoryId, search, onSave, isSaving }: SettingsListProps) {
  const filtered = settings.filter((s) => {
    if (categoryId !== 'all' && s.category !== categoryId) return false;
    if (!search) return true;
    const meta = getSettingMeta(s.key);
    const term = search.toLowerCase();
    return (
      s.key.toLowerCase().includes(term) ||
      (meta?.label.toLowerCase().includes(term) ?? false)
    );
  });

  if (filtered.length === 0) {
    const cat = findCategoryById(categoryId);
    return (
      <div className="p-8 text-center text-gray-500 dark:text-gray-400">
        <p>No settings in this category yet.</p>
        {cat && <p className="text-sm mt-2">{cat.entry.description}</p>}
      </div>
    );
  }

  return (
    <ul className="divide-y divide-gray-200 dark:divide-gray-700">
      {filtered.map((s) => {
        const meta = getSettingMeta(s.key);
        return (
          <li key={s.key} className="p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-medium">{meta?.label ?? s.key}</span>
                  {s.requires_restart && <RestartPill />}
                  {s.scope === 'federation' && <FederationBadge />}
                </div>
                {meta?.description && (
                  <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">{meta.description}</p>
                )}
                <p className="text-xs font-mono text-gray-500 dark:text-gray-500 mt-1">{s.key}</p>
              </div>
              <div className="w-72 flex-shrink-0">
                {meta?.editorHint === 'wizard' ? (
                  <WizardManagedHint />
                ) : s.is_masked ? (
                  <SecretReveal value={typeof s.value === 'string' ? s.value : ''} />
                ) : (
                  <SettingEditor setting={s} onSave={onSave} isSaving={isSaving} />
                )}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function WizardManagedHint() {
  return (
    <div className="text-xs text-gray-500 dark:text-gray-400 italic px-2 py-2 border border-dashed border-gray-300 dark:border-gray-600 rounded">
      Managed via the Admin Group wizard above.
    </div>
  );
}

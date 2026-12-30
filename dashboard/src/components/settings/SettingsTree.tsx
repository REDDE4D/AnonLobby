// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { TAXONOMY } from '../../utils/taxonomy';

interface SettingsTreeProps {
  selectedCategory: string;
  onSelect: (categoryId: string) => void;
  settingCounts: Record<string, number>;
}

export function SettingsTree({ selectedCategory, onSelect, settingCounts }: SettingsTreeProps) {
  return (
    <nav className="w-64 border-r border-gray-200 dark:border-gray-700 overflow-y-auto" aria-label="Settings categories">
      {TAXONOMY.map((group) => (
        <div key={group.grouping} className="mb-4">
          <h3 className="px-4 py-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
            {group.groupingLabel}
          </h3>
          <ul>
            {group.categories.map((cat) => {
              const isActive = cat.id === selectedCategory;
              const count = settingCounts[cat.id];
              return (
                <li key={cat.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(cat.id)}
                    aria-current={isActive ? 'true' : undefined}
                    className={`w-full flex items-center justify-between px-4 py-2 text-sm text-left ${
                      isActive
                        ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-200 font-medium'
                        : 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
                    }`}
                  >
                    <span>{cat.label}</span>
                    {typeof count === 'number' && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-gray-200 dark:bg-gray-700">
                        {count}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

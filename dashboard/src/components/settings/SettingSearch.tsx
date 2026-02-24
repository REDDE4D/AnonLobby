import { useState, useMemo, useRef, useEffect } from 'react';
import type { Setting } from '../../types';
import { getSettingLabel, SETTING_META, CATEGORY_META } from '../../utils/settingsMeta';

interface SettingSearchProps {
  settings: Record<string, Setting[]>;
  onSelect: (category: string, settingKey: string) => void;
}

interface SearchResult {
  setting: Setting;
  category: string;
  label: string;
  matchField: 'label' | 'key' | 'description';
}

export default function SettingSearch({ settings, onSelect }: SettingSearchProps) {
  const [query, setQuery] = useState('');
  const [isFocused, setIsFocused] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsFocused(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const results = useMemo((): SearchResult[] => {
    const q = query.toLowerCase().trim();
    if (!q || q.length < 2) return [];

    const matches: SearchResult[] = [];

    for (const [category, settingsList] of Object.entries(settings)) {
      for (const setting of settingsList) {
        const label = getSettingLabel(setting.key);
        const labelLower = label.toLowerCase();
        const keyLower = setting.key.toLowerCase();
        const descLower = (setting.description || '').toLowerCase();

        if (labelLower.includes(q)) {
          matches.push({ setting, category, label, matchField: 'label' });
        } else if (keyLower.includes(q)) {
          matches.push({ setting, category, label, matchField: 'key' });
        } else if (descLower.includes(q)) {
          matches.push({ setting, category, label, matchField: 'description' });
        }
      }
    }

    return matches.slice(0, 10);
  }, [query, settings]);

  const showDropdown = isFocused && query.length >= 2;

  return (
    <div ref={containerRef} className="relative">
      <div className="relative">
        <svg
          className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4.5 h-4.5 text-gray-400 dark:text-gray-500"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
          />
        </svg>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setIsFocused(true)}
          placeholder="Search settings..."
          className="w-full pl-10 pr-4 py-2.5 text-[14px] bg-gray-100 dark:bg-white/5 border-0 rounded-xl text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:ring-2 focus:ring-blue-500 outline-none"
        />
        {query && (
          <button
            onClick={() => {
              setQuery('');
              setIsFocused(false);
            }}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>

      {/* Results dropdown */}
      {showDropdown && (
        <div className="absolute top-full left-0 right-0 mt-1.5 bg-white dark:bg-[#2c2c2e] rounded-xl border border-black/[0.08] dark:border-white/[0.12] shadow-xl z-50 overflow-hidden max-h-80 overflow-y-auto">
          {results.length === 0 ? (
            <div className="px-4 py-3 text-[14px] text-gray-500 dark:text-gray-400">
              No settings found
            </div>
          ) : (
            results.map((result) => {
              const categoryMeta = CATEGORY_META[result.category];
              const settingMeta = SETTING_META[result.setting.key];
              return (
                <button
                  key={result.setting.key}
                  onClick={() => {
                    onSelect(result.category, result.setting.key);
                    setQuery('');
                    setIsFocused(false);
                  }}
                  className="w-full text-left px-4 py-2.5 hover:bg-gray-50 dark:hover:bg-white/[0.05] transition-colors flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-[14px] font-medium text-gray-900 dark:text-white truncate">
                      {result.label}
                    </p>
                    {result.matchField === 'key' && (
                      <p className="text-[12px] text-gray-400 dark:text-gray-500 font-mono truncate">
                        {result.setting.key}
                      </p>
                    )}
                    {result.matchField === 'description' && (
                      <p className="text-[12px] text-gray-400 dark:text-gray-500 truncate">
                        {result.setting.description}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {settingMeta?.subGroup && (
                      <span className="text-[11px] text-gray-400 dark:text-gray-500">
                        {settingMeta.subGroup}
                      </span>
                    )}
                    <span className="px-2 py-0.5 bg-gray-100 dark:bg-white/[0.08] text-[11px] font-medium text-gray-500 dark:text-gray-400 rounded-md">
                      {categoryMeta?.label || result.category}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

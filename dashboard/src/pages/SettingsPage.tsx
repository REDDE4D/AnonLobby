import { useState, useMemo, useRef, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { getSettings, updateSetting, refreshSettings } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { Navigate } from 'react-router-dom';
import type { Setting } from '../types';
import SettingEditor from '../components/settings/SettingEditor';
import SettingSearch from '../components/settings/SettingSearch';
import {
  getSettingLabel,
  getSettingSubGroup,
  getCategoryMeta,
} from '../utils/settingsMeta';

// Category icon components
function CategoryIcon({ icon, className }: { icon: string; className?: string }) {
  const cls = className || 'w-5 h-5';
  switch (icon) {
    case 'quota':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" />
        </svg>
      );
    case 'moderation':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
        </svg>
      );
    case 'relay':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 21L3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5" />
        </svg>
      );
    case 'alias':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
        </svg>
      );
    case 'ratelimit':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
      );
    case 'approval':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
      );
    case 'system':
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z" />
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
        </svg>
      );
    default:
      return (
        <svg className={cls} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 6h9.75M10.5 6a1.5 1.5 0 11-3 0m3 0a1.5 1.5 0 10-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-9.75 0h9.75" />
        </svg>
      );
  }
}

// Category order for the sidebar
const CATEGORY_ORDER = ['quotas', 'moderation', 'relay', 'aliases', 'rate_limits', 'approval', 'system'];

export default function SettingsPage() {
  const { isAdmin } = useAuth();
  const queryClient = useQueryClient();
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [highlightedSetting, setHighlightedSetting] = useState<string | null>(null);
  const settingRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const { data, isLoading } = useQuery({
    queryKey: ['settings'],
    queryFn: getSettings,
  });

  const updateMutation = useMutation({
    mutationFn: ({ key, value }: { key: string; value: any }) =>
      updateSetting(key, value),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings'] });
    },
  });

  const refreshMutation = useMutation({
    mutationFn: refreshSettings,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings'] });
    },
  });

  // Group settings by subGroup within the active category
  const subGrouped = useMemo(() => {
    if (!activeCategory || !data?.settings[activeCategory]) return {};

    const groups: Record<string, Setting[]> = {};
    for (const setting of data.settings[activeCategory]) {
      const sg = getSettingSubGroup(setting.key);
      if (!groups[sg]) groups[sg] = [];
      groups[sg].push(setting);
    }
    return groups;
  }, [activeCategory, data]);

  // Auto-select first available category
  useEffect(() => {
    if (!activeCategory && data?.settings) {
      const ordered = CATEGORY_ORDER.filter((c) => data.settings[c]);
      // Also include any categories not in the predefined order
      const extra = Object.keys(data.settings).filter((c) => !CATEGORY_ORDER.includes(c));
      const all = [...ordered, ...extra];
      if (all.length > 0) {
        setActiveCategory(all[0]);
      }
    }
  }, [data, activeCategory]);

  // Scroll to highlighted setting
  useEffect(() => {
    if (highlightedSetting && settingRefs.current[highlightedSetting]) {
      settingRefs.current[highlightedSetting]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const timeout = setTimeout(() => setHighlightedSetting(null), 2000);
      return () => clearTimeout(timeout);
    }
  }, [highlightedSetting]);

  const handleSearchSelect = (category: string, settingKey: string) => {
    setActiveCategory(category);
    // Wait for re-render then scroll to setting
    setTimeout(() => {
      setHighlightedSetting(settingKey);
    }, 50);
  };

  const handleSave = (key: string, value: any) => {
    updateMutation.mutate({ key, value });
  };

  if (!isAdmin) {
    return <Navigate to="/" replace />;
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500" />
      </div>
    );
  }

  // Build ordered categories list
  const categories = CATEGORY_ORDER.filter((c) => data?.settings[c]);
  const extraCategories = Object.keys(data?.settings || {}).filter((c) => !CATEGORY_ORDER.includes(c));
  const allCategories = [...categories, ...extraCategories];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-gray-900 dark:text-white">
            Settings
          </h1>
          <p className="text-[15px] text-gray-500 dark:text-gray-400 mt-1">
            Configure bot behavior and system options
          </p>
        </div>
        <button
          onClick={() => refreshMutation.mutate()}
          disabled={refreshMutation.isPending}
          className="px-5 py-2.5 bg-blue-500 text-white text-[15px] font-medium rounded-xl hover:bg-blue-600 active:scale-[0.98] transition-all disabled:opacity-50"
        >
          {refreshMutation.isPending ? 'Refreshing...' : 'Refresh Cache'}
        </button>
      </div>

      {/* Search */}
      {data?.settings && (
        <SettingSearch
          settings={data.settings}
          onSelect={handleSearchSelect}
        />
      )}

      <div className="flex flex-col md:flex-row gap-4 md:gap-6">
        {/* Category Sidebar - horizontal scroll on mobile, vertical sidebar on desktop */}
        <div className="w-full md:w-60 md:flex-shrink-0">
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm overflow-hidden md:sticky md:top-6">
            <nav className="py-1.5">
              <div className="flex md:flex-col overflow-x-auto md:overflow-x-visible gap-1 px-2 md:px-0 pb-1 md:pb-0 scrollbar-hide">
              {allCategories.map((category) => {
                const meta = getCategoryMeta(category);
                const isActive = activeCategory === category;
                const settingCount = data?.settings[category]?.length || 0;

                return (
                  <button
                    key={category}
                    onClick={() => setActiveCategory(category)}
                    className={`flex-shrink-0 md:flex-shrink md:w-full text-left px-3 py-2 md:px-4 md:py-3 flex items-center gap-2 md:gap-3 rounded-lg md:rounded-none transition-all ${
                      isActive
                        ? 'bg-blue-500/10 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400'
                        : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/[0.03]'
                    }`}
                  >
                    <CategoryIcon
                      icon={meta.icon}
                      className={`w-5 h-5 shrink-0 ${
                        isActive ? 'text-blue-500 dark:text-blue-400' : 'text-gray-400 dark:text-gray-500'
                      }`}
                    />
                    <span className={`text-[13px] md:text-[14px] whitespace-nowrap ${isActive ? 'font-semibold' : 'font-medium'}`}>
                      {meta.label}
                    </span>
                    <div className="hidden md:block min-w-0 flex-1">
                      <p className="text-[11px] text-gray-400 dark:text-gray-500 truncate">
                        {meta.description}
                      </p>
                    </div>
                    <span className={`hidden md:inline-flex text-[12px] font-medium px-1.5 py-0.5 rounded-md ${
                      isActive
                        ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                        : 'bg-gray-100 dark:bg-white/[0.06] text-gray-400 dark:text-gray-500'
                    }`}>
                      {settingCount}
                    </span>
                  </button>
                );
              })}
              </div>
            </nav>
          </div>
        </div>

        {/* Settings Content */}
        <div className="flex-1 min-w-0">
          {!activeCategory ? (
            <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-12 text-center">
              <svg className="w-12 h-12 mx-auto text-gray-300 dark:text-gray-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
              <p className="text-[15px] text-gray-500 dark:text-gray-400 mt-3">
                Select a category to view settings
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Category Header */}
              {(() => {
                const meta = getCategoryMeta(activeCategory);
                return (
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-blue-500/10 dark:bg-blue-500/15 flex items-center justify-center">
                      <CategoryIcon icon={meta.icon} className="w-5 h-5 text-blue-500 dark:text-blue-400" />
                    </div>
                    <div>
                      <h2 className="text-[20px] font-semibold text-gray-900 dark:text-white">
                        {meta.label}
                      </h2>
                      <p className="text-[13px] text-gray-500 dark:text-gray-400">
                        {meta.description}
                      </p>
                    </div>
                  </div>
                );
              })()}

              {/* Sub-grouped settings */}
              {Object.entries(subGrouped).map(([subGroup, settings]) => (
                <div
                  key={subGroup}
                  className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm overflow-hidden"
                >
                  {/* Sub-group header */}
                  <div className="px-5 py-3 border-b border-gray-100 dark:border-white/[0.06]">
                    <h3 className="text-[13px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                      {subGroup}
                    </h3>
                  </div>

                  {/* Settings list */}
                  <div className="divide-y divide-gray-50 dark:divide-white/[0.04]">
                    {settings.map((setting) => {
                      const isHighlighted = highlightedSetting === setting.key;
                      return (
                        <div
                          key={setting.key}
                          ref={(el) => { settingRefs.current[setting.key] = el; }}
                          className={`px-5 py-4 transition-colors duration-500 ${
                            isHighlighted ? 'bg-blue-50 dark:bg-blue-500/10' : ''
                          }`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 sm:gap-4">
                            {/* Label + description */}
                            <div className="flex-1 min-w-0">
                              <h4 className="text-[15px] font-medium text-gray-900 dark:text-white">
                                {getSettingLabel(setting.key)}
                              </h4>
                              {setting.description && (
                                <p className="text-[13px] text-gray-500 dark:text-gray-400 mt-0.5">
                                  {setting.description}
                                </p>
                              )}
                            </div>

                            {/* Editor */}
                            <div className="shrink-0 w-full sm:w-auto">
                              <SettingEditor
                                setting={setting}
                                onSave={handleSave}
                                isSaving={updateMutation.isPending}
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

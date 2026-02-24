import { useState, useCallback } from 'react';

const STORAGE_KEY = 'sidebar-collapsed-sections';

function loadCollapsedState(): Record<string, boolean> {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored ? JSON.parse(stored) : {};
  } catch {
    return {};
  }
}

function saveCollapsedState(state: Record<string, boolean>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore localStorage errors
  }
}

export function useCollapsibleSections(defaultOpenSections: string[]) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    const stored = loadCollapsedState();
    // For sections not in storage, use default (open if in defaultOpenSections)
    const initial: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(stored)) {
      initial[key] = value;
    }
    return initial;
  });

  const isOpen = useCallback(
    (sectionId: string) => {
      if (sectionId in collapsed) {
        return !collapsed[sectionId];
      }
      return defaultOpenSections.includes(sectionId);
    },
    [collapsed, defaultOpenSections]
  );

  const toggle = useCallback((sectionId: string) => {
    setCollapsed((prev) => {
      const next = { ...prev, [sectionId]: !prev[sectionId] };
      // If the section wasn't in state yet, it was open by default, so collapse it
      if (!(sectionId in prev)) {
        next[sectionId] = true;
      }
      saveCollapsedState(next);
      return next;
    });
  }, []);

  return { isOpen, toggle };
}

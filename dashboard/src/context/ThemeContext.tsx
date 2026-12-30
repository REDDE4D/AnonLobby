// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { type ThemeConfig, themes, DEFAULT_THEME } from '../themes/index';

interface ThemeContextValue {
 isDark: boolean;
 toggleTheme: () => void;
 currentTheme: ThemeConfig;
 setTheme: (themeId: string) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function applyTheme(theme: ThemeConfig): void {
 const root = document.documentElement;
 root.style.setProperty('--color-section-overview', theme.sections.overview);
 root.style.setProperty('--color-section-users', theme.sections.users);
 root.style.setProperty('--color-section-analytics', theme.sections.analytics);
 root.style.setProperty('--color-section-content', theme.sections.content);
 root.style.setProperty('--color-section-admin', theme.sections.admin);
 root.style.setProperty('--color-section-security', theme.sections.security);
 root.style.setProperty('--color-section-network', theme.sections.network);
 root.style.setProperty('--color-accent', theme.accent);
 root.style.setProperty('--color-accent-hover', theme.accentHover);
 root.style.setProperty('--gradient-from', theme.gradientFrom);
 root.style.setProperty('--gradient-via', theme.gradientVia);
 root.style.setProperty('--gradient-to', theme.gradientTo);
 root.style.setProperty('--glow-color', theme.glowColor);
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
 const [isDark, setIsDark] = useState(() => {
 // Check localStorage first, then system preference
 const stored = localStorage.getItem('theme');
 if (stored) {
 return stored === 'dark';
 }
 return window.matchMedia('(prefers-color-scheme: dark)').matches;
 });

 const [currentTheme, setCurrentTheme] = useState<ThemeConfig>(() => {
 const storedThemeId = localStorage.getItem('dashboard_theme');
 if (storedThemeId && themes[storedThemeId]) {
 return themes[storedThemeId];
 }
 return themes[DEFAULT_THEME];
 });

 useEffect(() => {
 // Apply dark class to document
 if (isDark) {
 document.documentElement.classList.add('dark');
 } else {
 document.documentElement.classList.remove('dark');
 }
 // Save preference
 localStorage.setItem('theme', isDark ? 'dark' : 'light');
 }, [isDark]);

 // Apply theme CSS custom properties on mount and when theme changes
 useEffect(() => {
 applyTheme(currentTheme);
 }, [currentTheme]);

 const toggleTheme = () => {
 setIsDark(!isDark);
 };

 const setTheme = useCallback((themeId: string) => {
 const theme = themes[themeId];
 if (theme) {
 setCurrentTheme(theme);
 localStorage.setItem('dashboard_theme', themeId);
 }
 }, []);

 return (
 <ThemeContext.Provider value={{ isDark, toggleTheme, currentTheme, setTheme }}>
 {children}
 </ThemeContext.Provider>
 );
}

export function useTheme() {
 const context = useContext(ThemeContext);
 if (!context) {
 throw new Error('useTheme must be used within a ThemeProvider');
 }
 return context;
}

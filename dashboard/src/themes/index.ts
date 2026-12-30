// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

export interface ThemeConfig {
  id: string;
  name: string;
  description: string;
  preview: string[]; // Array of colors for the preview swatches
  sections: {
    overview: string;
    users: string;
    analytics: string;
    content: string;
    admin: string;
    security: string;
    network: string;
  };
  accent: string;
  accentHover: string;
  gradientFrom: string;
  gradientVia: string;
  gradientTo: string;
  glowColor: string;
}

export const themes: Record<string, ThemeConfig> = {
  vibrant: {
    id: 'vibrant',
    name: 'Vibrant',
    description: 'Bold, colorful palette with distinct section colors',
    preview: ['#818cf8', '#a78bfa', '#22d3ee', '#fbbf24', '#f87171', '#34d399'],
    sections: {
      overview: '#818cf8',
      users: '#a78bfa',
      analytics: '#22d3ee',
      content: '#fbbf24',
      admin: '#f87171',
      security: '#34d399',
      network: '#60a5fa',
    },
    accent: '#818cf8',
    accentHover: '#6366f1',
    gradientFrom: '#4f46e5',
    gradientVia: '#7c3aed',
    gradientTo: '#a21caf',
    glowColor: 'rgba(129, 140, 248, 0.35)',
  },
  ocean: {
    id: 'ocean',
    name: 'Ocean',
    description: 'Cool blues and teals inspired by the sea',
    preview: ['#38bdf8', '#818cf8', '#2dd4bf', '#22d3ee', '#60a5fa', '#0ea5e9'],
    sections: {
      overview: '#38bdf8',
      users: '#818cf8',
      analytics: '#2dd4bf',
      content: '#22d3ee',
      admin: '#60a5fa',
      security: '#0ea5e9',
      network: '#0284c7',
    },
    accent: '#38bdf8',
    accentHover: '#0ea5e9',
    gradientFrom: '#0369a1',
    gradientVia: '#4f46e5',
    gradientTo: '#0d9488',
    glowColor: 'rgba(56, 189, 248, 0.35)',
  },
  sunset: {
    id: 'sunset',
    name: 'Sunset',
    description: 'Warm oranges, pinks, and reds',
    preview: ['#fb923c', '#f472b6', '#f87171', '#fbbf24', '#fb7185', '#e879f9'],
    sections: {
      overview: '#fb923c',
      users: '#f472b6',
      analytics: '#e879f9',
      content: '#fbbf24',
      admin: '#f87171',
      security: '#fb7185',
      network: '#f43f5e',
    },
    accent: '#fb923c',
    accentHover: '#ea580c',
    gradientFrom: '#c2410c',
    gradientVia: '#be185d',
    gradientTo: '#7e22ce',
    glowColor: 'rgba(251, 146, 60, 0.35)',
  },
  forest: {
    id: 'forest',
    name: 'Forest',
    description: 'Natural greens and earthy tones',
    preview: ['#4ade80', '#34d399', '#a3e635', '#fbbf24', '#f87171', '#2dd4bf'],
    sections: {
      overview: '#4ade80',
      users: '#34d399',
      analytics: '#2dd4bf',
      content: '#fbbf24',
      admin: '#f87171',
      security: '#a3e635',
      network: '#38bdf8',
    },
    accent: '#4ade80',
    accentHover: '#16a34a',
    gradientFrom: '#166534',
    gradientVia: '#047857',
    gradientTo: '#0f766e',
    glowColor: 'rgba(74, 222, 128, 0.35)',
  },
  monochrome: {
    id: 'monochrome',
    name: 'Monochrome',
    description: 'Clean, minimal grayscale with blue accent',
    preview: ['#94a3b8', '#64748b', '#cbd5e1', '#94a3b8', '#475569', '#60a5fa'],
    sections: {
      overview: '#94a3b8',
      users: '#64748b',
      analytics: '#94a3b8',
      content: '#cbd5e1',
      admin: '#475569',
      security: '#94a3b8',
      network: '#60a5fa',
    },
    accent: '#60a5fa',
    accentHover: '#3b82f6',
    gradientFrom: '#1e293b',
    gradientVia: '#334155',
    gradientTo: '#1d4ed8',
    glowColor: 'rgba(96, 165, 250, 0.35)',
  },
};

export const DEFAULT_THEME = 'vibrant';

// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import LoginPage from './LoginPage';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ isAuthenticated: false, isLoading: false, mfaRequired: false }),
}));

vi.mock('../context/ThemeContext', () => ({
  useTheme: () => ({ isDark: false }),
}));

describe('dashboard sign-in', () => {
  it.each(['/', '/login'])('shows the sign-in form immediately at %s', (path) => {
    render(
      <MemoryRouter initialEntries={[path]}>
        <LoginPage />
      </MemoryRouter>
    );

    expect(screen.getByRole('heading', { name: 'Sign In' })).toBeVisible();
    expect(screen.getByRole('textbox', { name: 'Telegram ID' })).toBeVisible();
  });
});

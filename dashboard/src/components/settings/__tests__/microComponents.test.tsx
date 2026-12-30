// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { render, screen, fireEvent } from '@testing-library/react';
import { RestartPill } from '../RestartPill';
import { FederationBadge } from '../FederationBadge';
import { SecretReveal } from '../SecretReveal';

describe('RestartPill', () => {
  it('renders pill text', () => {
    render(<RestartPill />);
    expect(screen.getByText(/restart required/i)).toBeInTheDocument();
  });
});

describe('FederationBadge', () => {
  it('renders federation badge', () => {
    render(<FederationBadge />);
    expect(screen.getByText(/federation-shared/i)).toBeInTheDocument();
  });
});

describe('SecretReveal', () => {
  it('shows bullets by default', () => {
    render(<SecretReveal value="hidden-value" />);
    expect(screen.getByText('••••••')).toBeInTheDocument();
  });

  it('reveals value on click', () => {
    render(<SecretReveal value="hidden-value" />);
    fireEvent.click(screen.getByRole('button', { name: /reveal/i }));
    expect(screen.getByText('hidden-value')).toBeInTheDocument();
  });
});

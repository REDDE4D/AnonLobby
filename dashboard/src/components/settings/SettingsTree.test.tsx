// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { render, screen, fireEvent } from '@testing-library/react';
import { SettingsTree } from './SettingsTree';

describe('SettingsTree', () => {
  it('renders both groupings and all categories', () => {
    render(<SettingsTree selectedCategory="quotas" onSelect={() => {}} settingCounts={{}} />);
    expect(screen.getByText('Lobby behavior')).toBeInTheDocument();
    expect(screen.getByText('Operator / Infra')).toBeInTheDocument();
    expect(screen.getByText('Quotas')).toBeInTheDocument();
    expect(screen.getByText('Groups')).toBeInTheDocument();
  });

  it('marks the selected category as active', () => {
    render(<SettingsTree selectedCategory="moderation" onSelect={() => {}} settingCounts={{}} />);
    const item = screen.getByText('Moderation').closest('button');
    expect(item).toHaveAttribute('aria-current', 'true');
  });

  it('calls onSelect when a category is clicked', () => {
    const onSelect = vi.fn();
    render(<SettingsTree selectedCategory="quotas" onSelect={onSelect} settingCounts={{}} />);
    fireEvent.click(screen.getByText('Topics'));
    expect(onSelect).toHaveBeenCalledWith('topics');
  });

  it('shows count badges when settingCounts is supplied', () => {
    render(<SettingsTree selectedCategory="quotas" onSelect={() => {}} settingCounts={{ quotas: 5, moderation: 12 }} />);
    expect(screen.getByText('5')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
  });
});

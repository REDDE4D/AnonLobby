// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { render, screen } from '@testing-library/react';
import { SettingsList } from './SettingsList';
import type { Setting } from '../../types';

const fakeSettings: Setting[] = [
  {
    key: 'lobby_name',
    value: 'Test',
    type: 'string',
    description: 'Display name for this lobby.',
    category: 'system',
    requires_restart: false,
    is_secret: false,
    is_masked: false,
    scope: 'bot',
  },
  {
    key: 'queue_enabled',
    value: true,
    type: 'boolean',
    description: 'Enable BullMQ-based asynchronous relay processing.',
    category: 'queue',
    requires_restart: true,
    is_secret: false,
    is_masked: false,
    scope: 'bot',
  },
];

const noop = () => {};

describe('SettingsList', () => {
  it('renders restart pill for restart-required settings', () => {
    render(<SettingsList settings={fakeSettings} categoryId="queue" search="" onSave={noop} isSaving={false} />);
    expect(screen.getByText(/restart required/i)).toBeInTheDocument();
  });

  it('shows empty state when no settings match', () => {
    render(<SettingsList settings={[]} categoryId="appeals" search="" onSave={noop} isSaving={false} />);
    expect(screen.getByText(/no settings/i)).toBeInTheDocument();
  });

  it('filters by search term', () => {
    render(<SettingsList settings={fakeSettings} categoryId="all" search="queue" onSave={noop} isSaving={false} />);
    expect(screen.queryByText('lobby_name')).toBeNull();
    expect(screen.getByText('queue_enabled')).toBeInTheDocument();
  });
});

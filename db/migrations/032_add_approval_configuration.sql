-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add approval configuration settings
-- Created: 2025-12-22
-- Description: Adds configurable approval system settings to enable multi-mode approval workflows
-- Note: Requires migration 031_add_approval_category_enum.sql to be run first

-- Add approval configuration settings
INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  (
    'approval_enabled',
    'true',
    'approval',
    'boolean',
    'Enable or disable the approval system entirely. When disabled, users can join the lobby immediately after setting their alias.',
    null,
    null
  ),
  (
    'approval_mode',
    '"media"',
    'approval',
    'string',
    'Approval trigger mode: "media" (require media submission), "text" (require text introduction), "instant" (immediate approval request), or "hybrid" (combine media and text)',
    null,
    null
  ),
  (
    'approval_text_min_length',
    '50',
    'approval',
    'number',
    'Minimum character length for text introductions (used in text and hybrid modes)',
    10,
    1000
  ),
  (
    'approval_text_max_length',
    '500',
    'approval',
    'number',
    'Maximum character length for text introductions (used in text and hybrid modes)',
    50,
    2000
  ),
  (
    'approval_hybrid_require_both',
    'true',
    'approval',
    'boolean',
    'In hybrid mode, require both media AND text (true) or either media OR text (false)',
    null,
    null
  )
ON CONFLICT (key) DO NOTHING;

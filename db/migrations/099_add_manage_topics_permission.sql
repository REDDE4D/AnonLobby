-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Add manage_topics permission to admin system role
-- Allows admins to create, edit, and delete lobby topics

UPDATE roles SET permissions = jsonb_set(permissions, '{manage_topics}', 'true')
WHERE name = 'admin' AND is_system = true;

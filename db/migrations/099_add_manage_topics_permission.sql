-- Add manage_topics permission to admin system role
-- Allows admins to create, edit, and delete lobby topics

UPDATE roles SET permissions = jsonb_set(permissions, '{manage_topics}', 'true')
WHERE name = 'admin' AND is_system = true;

// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import DOMPurify from 'dompurify';

const ALLOWED_TAGS = ['b', 'i', 'u', 's', 'code', 'pre', 'br', 'a', 'p', 'em', 'strong'];
const ALLOWED_ATTR = ['href', 'target', 'rel'];
const ALLOWED_URI_REGEXP = /^(?:(?:https?|mailto):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;

export function sanitizeHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOWED_URI_REGEXP,
  });
}

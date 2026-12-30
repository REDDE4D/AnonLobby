// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { createHash } from "node:crypto";
import { LRUCache } from "../../../utils/lruCache";

const cache = new LRUCache<string, number>({
  maxSize: 5000,
  ttlMs: 5 * 60 * 1000, // upper bound; per-entry TTL stored in value
});
cache.startAutoCleanup(60 * 1000);

function normalize(content: string): string {
  return content.toLowerCase().replace(/\s+/g, " ").trim();
}

export function computeDenyKey(senderTelegramId: number, content: string): string {
  const h = createHash("sha256");
  h.update(String(senderTelegramId));
  h.update("|");
  h.update(normalize(content));
  return h.digest("base64url").slice(0, 22);
}

export function addDeny(key: string, ttlMs: number): void {
  cache.set(key, Date.now() + ttlMs);
}

export function isDenied(key: string): boolean {
  const expiresAt = cache.get(key);
  if (expiresAt === undefined) return false;
  if (Date.now() > expiresAt) {
    cache.delete(key);
    return false;
  }
  return true;
}

/** Test-only. */
export function __resetForTests(): void {
  cache.clear();
}

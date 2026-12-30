// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// src/bot/services/syncedRelay/peerAllowlist.ts
import { logger } from "../../../utils/logger";

interface Peer {
  botId: string;
  username: string;
  usernameLower: string;
}

interface State {
  peers: Map<string, Peer>; // keyed by usernameLower
  byBotId: Map<string, Peer>;
  secrets: string[];
}

let state: State = { peers: new Map(), byBotId: new Map(), secrets: [] };

export interface AllowlistInput {
  peers: Array<{ botId: string; username: string }>;
  secret?: string;
  previousSecret?: string;
}

/**
 * Replace the cached allowlist from federation info. Call after each
 * federation refresh.
 */
export function refreshFromFederationInfo(input: AllowlistInput): void {
  const next: State = {
    peers: new Map(),
    byBotId: new Map(),
    secrets: [],
  };
  for (const p of input.peers) {
    const peer: Peer = {
      botId: p.botId,
      username: p.username,
      usernameLower: p.username.toLowerCase(),
    };
    next.peers.set(peer.usernameLower, peer);
    next.byBotId.set(peer.botId, peer);
  }
  if (input.secret) next.secrets.push(input.secret);
  if (input.previousSecret) next.secrets.push(input.previousSecret);
  state = next;
  logger.info("[syncedRelay] peer allowlist refreshed", {
    peerCount: state.peers.size,
    hasPrevious: !!input.previousSecret,
  });
}

function normalize(username: string): string {
  return (username.startsWith("@") ? username.slice(1) : username).toLowerCase();
}

export function isPeerUsername(username: string | undefined): boolean {
  if (!username) return false;
  return state.peers.has(normalize(username));
}

export function getPeerByUsername(username: string): { botId: string; username: string } | null {
  const peer = state.peers.get(normalize(username));
  return peer ? { botId: peer.botId, username: peer.username } : null;
}

export function getPeerByBotId(botId: string): { botId: string; username: string } | null {
  const peer = state.byBotId.get(botId);
  return peer ? { botId: peer.botId, username: peer.username } : null;
}

export function listPeers(): Array<{ botId: string; username: string }> {
  return Array.from(state.peers.values()).map((p) => ({
    botId: p.botId,
    username: p.username,
  }));
}

export function getActiveSecrets(): string[] {
  return [...state.secrets];
}

/** Test-only. */
export function __resetForTests(): void {
  state = { peers: new Map(), byBotId: new Map(), secrets: [] };
}

// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Rules API Client
 * Lobby rules CRUD and reordering.
 */

import { getBotApi, api } from './apiBase';

export interface Rule {
  id: number;
  ruleNumber: number;
  icon: string;
  title: string;
  description: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export async function getRules(): Promise<{ rules: Rule[] }> {
  const { data } = await getBotApi().get('/rules');
  return data;
}

export async function createRule(rule: {
  ruleNumber: number;
  icon: string;
  title: string;
  description: string;
}): Promise<Rule> {
  const { data } = await getBotApi().post('/rules', rule);
  return data;
}

export async function updateRule(id: number, rule: {
  icon: string;
  title: string;
  description: string;
}): Promise<Rule> {
  const { data } = await getBotApi().put(`/rules/${id}`, rule);
  return data;
}

export async function toggleRule(id: number): Promise<Rule> {
  const { data } = await getBotApi().patch(`/rules/${id}/toggle`);
  return data;
}

export async function deleteRuleApi(id: number): Promise<void> {
  await getBotApi().delete(`/rules/${id}`);
}

export async function reorderRules(orders: { id: number; ruleNumber: number }[]): Promise<{ rules: Rule[] }> {
  const { data } = await getBotApi().post('/rules/reorder', { orders });
  return data;
}

export interface CopyRulesResult {
  success: boolean;
  results: { ruleNumber: number; title: string; success: boolean; error?: string }[];
  summary: { total: number; succeeded: number; failed: number };
  sourceBotName: string;
  targetBotName: string;
}

export async function copyRulesToBot(
  sourceBotId: string,
  targetBotId: string,
  replaceExisting: boolean
): Promise<CopyRulesResult> {
  const { data } = await api.post('/cross-bot-rules/copy', {
    sourceBotId,
    targetBotId,
    replaceExisting,
  });
  return data;
}

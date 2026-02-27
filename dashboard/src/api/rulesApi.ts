/**
 * Rules API Client
 * Lobby rules CRUD and reordering.
 */

import { getBotApi } from './apiBase';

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

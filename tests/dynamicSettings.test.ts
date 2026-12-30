// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import * as dynamicSettings from '../src/utils/dynamicSettings';
import { settingsManager } from '../src/utils/settingsManager';

describe('dynamicSettings', () => {
  beforeEach(() => {
    // Stub the cache directly to control tests
    (settingsManager as any).cache = new Map();
  });

  describe('getAdminGroupChatId', () => {
    it('returns DB value when present', () => {
      (settingsManager as any).cache.set('admin_group_chat_id', '-100123');
      process.env.ADMIN_GROUP_CHAT_ID = '-100999';
      expect(dynamicSettings.getAdminGroupChatId()).toBe('-100123');
    });

    it('falls back to env when DB value is empty string', () => {
      (settingsManager as any).cache.set('admin_group_chat_id', '');
      process.env.ADMIN_GROUP_CHAT_ID = '-100999';
      expect(dynamicSettings.getAdminGroupChatId()).toBe('-100999');
    });

    it('returns undefined when neither set', () => {
      (settingsManager as any).cache.set('admin_group_chat_id', '');
      delete process.env.ADMIN_GROUP_CHAT_ID;
      expect(dynamicSettings.getAdminGroupChatId()).toBeUndefined();
    });
  });

  describe('getQueueWorkerConcurrency', () => {
    it('returns DB integer when present', () => {
      (settingsManager as any).cache.set('queue_worker_concurrency', 8);
      expect(dynamicSettings.getQueueWorkerConcurrency()).toBe(8);
    });

    it('parses env integer when DB unset', () => {
      (settingsManager as any).cache.delete('queue_worker_concurrency');
      process.env.QUEUE_WORKER_CONCURRENCY = '12';
      expect(dynamicSettings.getQueueWorkerConcurrency()).toBe(12);
    });

    it('uses documented default when both unset', () => {
      (settingsManager as any).cache.delete('queue_worker_concurrency');
      delete process.env.QUEUE_WORKER_CONCURRENCY;
      expect(dynamicSettings.getQueueWorkerConcurrency()).toBe(5);
    });
  });

  describe('getDashboardEnabled', () => {
    it('returns DB boolean when present', () => {
      (settingsManager as any).cache.set('dashboard_enabled', false);
      process.env.DASHBOARD_ENABLED = 'true';
      expect(dynamicSettings.getDashboardEnabled()).toBe(false);
    });

    it('keeps the dashboard disabled when the environment opts out', () => {
      (settingsManager as any).cache.set('dashboard_enabled', true);
      process.env.DASHBOARD_ENABLED = 'false';
      expect(dynamicSettings.getDashboardEnabled()).toBe(false);
    });

    it('is off by default even if the database is seeded with true', () => {
      (settingsManager as any).cache.set('dashboard_enabled', true);
      const previous = process.env.DASHBOARD_ENABLED;
      try {
        delete process.env.DASHBOARD_ENABLED;
        expect(dynamicSettings.getDashboardEnabled()).toBe(false);
      } finally {
        if (previous !== undefined) process.env.DASHBOARD_ENABLED = previous;
      }
    });

    it('allows explicit opt-in when no database setting exists', () => {
      process.env.DASHBOARD_ENABLED = 'true';
      expect(dynamicSettings.getDashboardEnabled()).toBe(true);
    });
  });

  describe('getFlagTopicId', () => {
    it('returns DB value when present', () => {
      (settingsManager as any).cache.set('flag_topic_id', '7');
      process.env.FLAG_TOPIC_ID = '99';
      expect(dynamicSettings.getFlagTopicId()).toBe('7');
    });

    it('falls back to env when DB value is empty string', () => {
      (settingsManager as any).cache.set('flag_topic_id', '');
      process.env.FLAG_TOPIC_ID = '99';
      expect(dynamicSettings.getFlagTopicId()).toBe('99');
    });

    it('returns undefined when neither set', () => {
      (settingsManager as any).cache.set('flag_topic_id', '');
      delete process.env.FLAG_TOPIC_ID;
      expect(dynamicSettings.getFlagTopicId()).toBeUndefined();
    });
  });

  describe('getPurchaseTopicId', () => {
    it('returns DB value when present', () => {
      (settingsManager as any).cache.set('purchase_topic_id', '12');
      process.env.PURCHASE_TOPIC_ID = '99';
      expect(dynamicSettings.getPurchaseTopicId()).toBe('12');
    });

    it('falls back to env when DB value is empty string', () => {
      (settingsManager as any).cache.set('purchase_topic_id', '');
      process.env.PURCHASE_TOPIC_ID = '99';
      expect(dynamicSettings.getPurchaseTopicId()).toBe('99');
    });

    it('returns undefined when neither set', () => {
      (settingsManager as any).cache.set('purchase_topic_id', '');
      delete process.env.PURCHASE_TOPIC_ID;
      expect(dynamicSettings.getPurchaseTopicId()).toBeUndefined();
    });
  });

  describe('getAppealEnabled', () => {
    it('returns DB boolean when present', () => {
      (settingsManager as any).cache.set('appeal_enabled', false);
      process.env.APPEAL_ENABLED = 'true';
      expect(dynamicSettings.getAppealEnabled()).toBe(false);
    });

    it('parses env "true"/"false" when DB unset', () => {
      (settingsManager as any).cache.delete('appeal_enabled');
      process.env.APPEAL_ENABLED = 'false';
      expect(dynamicSettings.getAppealEnabled()).toBe(false);
    });

    it('uses documented default (true) when both unset', () => {
      (settingsManager as any).cache.delete('appeal_enabled');
      delete process.env.APPEAL_ENABLED;
      expect(dynamicSettings.getAppealEnabled()).toBe(true);
    });
  });

  describe('getAppealCooldownHours', () => {
    it('returns DB integer when present', () => {
      (settingsManager as any).cache.set('appeal_cooldown_hours', 48);
      expect(dynamicSettings.getAppealCooldownHours()).toBe(48);
    });

    it('parses env integer when DB unset', () => {
      (settingsManager as any).cache.delete('appeal_cooldown_hours');
      process.env.APPEAL_COOLDOWN_HOURS = '12';
      expect(dynamicSettings.getAppealCooldownHours()).toBe(12);
    });

    it('uses documented default (24) when both unset', () => {
      (settingsManager as any).cache.delete('appeal_cooldown_hours');
      delete process.env.APPEAL_COOLDOWN_HOURS;
      expect(dynamicSettings.getAppealCooldownHours()).toBe(24);
    });
  });

  describe('getAppealsTopicId', () => {
    it('returns DB value when present', () => {
      (settingsManager as any).cache.set('appeals_topic_id', '12');
      process.env.APPEALS_TOPIC_ID = '99';
      expect(dynamicSettings.getAppealsTopicId()).toBe('12');
    });

    it('falls back to env when DB value is empty string', () => {
      (settingsManager as any).cache.set('appeals_topic_id', '');
      process.env.APPEALS_TOPIC_ID = '99';
      expect(dynamicSettings.getAppealsTopicId()).toBe('99');
    });

    it('returns undefined when neither set', () => {
      (settingsManager as any).cache.set('appeals_topic_id', '');
      delete process.env.APPEALS_TOPIC_ID;
      expect(dynamicSettings.getAppealsTopicId()).toBeUndefined();
    });
  });
});

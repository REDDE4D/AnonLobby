// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Queue } from "bullmq";
import type { Api } from "grammy";
import Redis from "ioredis";
import { redisConnection } from "../../queue/queueConfig";
import { QueueNames } from "../../queue/queueNames";

let lastSuccessfulPoll: number | undefined;

export function observeTelegramPolling(api: Api): void {
  api.config.use(async (previous, method, payload, signal) => {
    const response = await previous(method, payload, signal);
    if (method === "getUpdates" && response.ok) lastSuccessfulPoll = Date.now();
    return response;
  });
}

export function getLastSuccessfulPoll(): number | undefined {
  return lastSuccessfulPoll;
}

const queueSampleLimit = 25;

async function readRelayQueue(queue: Queue) {
  const [counts, workers, queuedJobs, failures] = await Promise.all([
    queue.getJobCounts("waiting", "prioritized", "active", "delayed", "failed"),
    queue.getWorkers(),
    queue.getJobs(["waiting", "prioritized"], 0, queueSampleLimit - 1, true),
    queue.getFailed(0, 0),
  ]);

  const pending = counts.waiting + counts.prioritized;
  const oldest = queuedJobs.reduce<number | undefined>(
    (timestamp, job) => timestamp === undefined ? job.timestamp : Math.min(timestamp, job.timestamp),
    undefined,
  );
  return {
    workerCount: workers.some((worker) => worker.name === "GCP does not support client list")
      ? undefined
      : workers.length,
    pending,
    active: counts.active,
    delayed: counts.delayed,
    retainedFailures: counts.failed,
    latestFailure: failures[0]?.finishedOn,
    oldestQueuedAt: oldest,
    ageIsSampled: pending > queuedJobs.length,
  };
}

export async function getRelayHealth() {
  // Health probes should fail promptly even if the relay Redis client is
  // retrying commands indefinitely during an outage.
  const connection = new Redis({
    ...redisConnection,
    lazyConnect: true,
    connectTimeout: 2500,
    commandTimeout: 3000,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  // The rejected connection/command is reported by the caller.
  connection.on("error", () => {});
  try {
    await connection.connect();
    const relay = new Queue(QueueNames.RELAY, { connection });
    const albums = new Queue(QueueNames.MEDIA_GROUP_RELAY, { connection });
    try {
      const [single, mediaGroup] = await Promise.all([readRelayQueue(relay), readRelayQueue(albums)]);
      return { single, mediaGroup };
    } finally {
      await Promise.allSettled([relay.close(), albums.close()]);
    }
  } finally {
    connection.disconnect();
  }
}

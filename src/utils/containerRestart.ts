// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import Redis from "ioredis";
import { redisConnection } from "../queue/queueConfig";
import { config } from "./config";
import { logger } from "./logger";

const channel = `anonlobby:${config.redisDb}:${config.queuePrefix}:restart-worker`;

export function isContainerRestartEnabled(): boolean {
  return process.env.ANONLOBBY_RESTART_DRIVER === "docker";
}

export async function requestWorkerRestart(): Promise<number> {
  const client = new Redis({
    ...redisConnection,
    lazyConnect: true,
    connectTimeout: 3000,
    commandTimeout: 5000,
    retryStrategy: () => null,
  });
  client.on("error", (error) => logger.warn("Restart publisher error", { error }));
  try {
    return await client.publish(channel, "restart");
  } finally {
    client.disconnect();
  }
}

export async function subscribeToWorkerRestart(restart: () => void): Promise<Redis> {
  const client = new Redis({
    ...redisConnection,
    connectTimeout: 3000,
    commandTimeout: 5000,
  });
  client.on("error", (error) => logger.warn("Restart subscriber error", { error }));
  client.on("message", (receivedChannel, message) => {
    if (receivedChannel === channel && message === "restart") restart();
  });
  try {
    await client.subscribe(channel);
    return client;
  } catch (error) {
    client.disconnect();
    throw error;
  }
}

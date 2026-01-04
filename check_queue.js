const { Queue } = require("bullmq");
const Redis = require("ioredis");

async function checkQueue() {
  const connection = new Redis({
    host: "localhost",
    port: 6379,
    password: "J6m!ViNgmoTeUq9t!DJJ*hEvzx-",
    maxRetriesPerRequest: null,
  });

  const relayQueue = new Queue("relay-queue", { connection });

  try {
    const counts = await Promise.all([
      relayQueue.getWaitingCount(),
      relayQueue.getActiveCount(),
      relayQueue.getCompletedCount(),
      relayQueue.getFailedCount(),
      relayQueue.getDelayedCount(),
    ]);

    console.log("Relay Queue Status:");
    console.log("  Waiting:", counts[0]);
    console.log("  Active:", counts[1]);
    console.log("  Completed:", counts[2]);
    console.log("  Failed:", counts[3]);
    console.log("  Delayed:", counts[4]);

    if (counts[3] > 0) {
      console.log("\nRecent failed jobs:");
      const failedJobs = await relayQueue.getFailed(0, 5);
      for (const job of failedJobs) {
        const reason = job.failedReason || "Unknown";
        console.log("  Job", job.id + ":", reason.substring(0, 100));
      }
    }

    // Check oldest waiting/active job
    if (counts[0] > 0) {
      const waitingJobs = await relayQueue.getWaiting(0, 1);
      if (waitingJobs.length > 0) {
        const age = Date.now() - waitingJobs[0].timestamp;
        console.log(
          "\nOldest waiting job age:",
          Math.floor(age / 1000),
          "seconds"
        );
      }
    }
  } catch (error) {
    console.error("Error:", error.message);
  } finally {
    await relayQueue.close();
    await connection.quit();
  }
}

checkQueue();

const MEMORY_LOG_INTERVAL_MS = 60_000;
const MEMORY_PRESSURE_RSS_BYTES = Math.max(
  220 * 1024 * 1024,
  Number.parseInt(process.env.BOT_MEMORY_PRESSURE_RSS_MB || "280", 10) * 1024 * 1024,
);

let watchdogHandle = null;

function formatMb(bytes) {
  return Math.round((Number(bytes) || 0) / 1024 / 1024);
}

function readMemorySnapshot() {
  const usage = process.memoryUsage();
  return {
    rssMb: formatMb(usage.rss),
    heapUsedMb: formatMb(usage.heapUsed),
    heapTotalMb: formatMb(usage.heapTotal),
    externalMb: formatMb(usage.external),
  };
}

function sweepDiscordCaches(client) {
  try {
    client?.sweepers?.messages?.sweep?.(() => true);
  } catch {
    // cache sweep is best-effort
  }

  try {
    for (const guild of client?.guilds?.cache?.values?.() || []) {
      guild.members?.cache?.sweep?.(
        (member) => member.id !== guild.members.me?.id && !member.user?.bot,
      );
      guild.channels?.cache?.sweep?.((channel) => Boolean(channel?.messages?.cache?.size === 0) && false);
    }
  } catch {
    // ignore
  }
}

function startMemoryWatchdog(client) {
  if (watchdogHandle) return watchdogHandle;

  watchdogHandle = setInterval(() => {
    const snapshot = readMemorySnapshot();
    const underPressure = snapshot.rssMb * 1024 * 1024 >= MEMORY_PRESSURE_RSS_BYTES;

    if (underPressure) {
      console.warn("[memory]", {
        ...snapshot,
        action: "sweep",
      });
      sweepDiscordCaches(client);
      if (typeof global.gc === "function") {
        try {
          global.gc();
        } catch {
          // gc is optional
        }
      }
    }
  }, MEMORY_LOG_INTERVAL_MS);

  if (typeof watchdogHandle.unref === "function") {
    watchdogHandle.unref();
  }

  return watchdogHandle;
}

module.exports = {
  readMemorySnapshot,
  startMemoryWatchdog,
};

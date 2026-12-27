const { createClient } = require("@supabase/supabase-js");
const { env } = require("../config/env");

const REQUEST_TIMEOUT_MS = Math.max(
  4_000,
  Number.parseInt(process.env.SUPABASE_REQUEST_TIMEOUT_MS || "12000", 10) || 12_000,
);

function createFetchWithTimeout(timeoutMs) {
  return async function fetchWithTimeout(input, init = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const originalSignal = init.signal;
    const onAbort = () => controller.abort();

    if (originalSignal) {
      if (originalSignal.aborted) {
        controller.abort();
      } else {
        originalSignal.addEventListener("abort", onAbort, { once: true });
      }
    }

    try {
      return await fetch(input, {
        ...init,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
      originalSignal?.removeEventListener?.("abort", onAbort);
    }
  };
}

const supabase = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
  global: {
    fetch: createFetchWithTimeout(REQUEST_TIMEOUT_MS),
  },
  realtime: {
    timeout: 20_000,
  },
});

function isRetryableDatabaseError(error) {
  const message = String(error?.message || error || "").toLowerCase();
  return (
    message.includes("fetch failed") ||
    message.includes("network") ||
    message.includes("timeout") ||
    message.includes("aborted") ||
    message.includes("econnreset") ||
    message.includes("enotfound") ||
    message.includes("eai_again") ||
    message.includes("socket") ||
    message.includes("503") ||
    message.includes("502") ||
    message.includes("504") ||
    message.includes("cloudflare")
  );
}

async function withDatabaseRetry(operation, options = {}) {
  const attempts = Math.max(1, Number(options.attempts) || 3);
  const baseDelayMs = Math.max(150, Number(options.baseDelayMs) || 350);
  let lastError = null;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !isRetryableDatabaseError(error)) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * attempt));
    }
  }

  throw lastError;
}

module.exports = {
  supabase,
  withDatabaseRetry,
  isRetryableDatabaseError,
};

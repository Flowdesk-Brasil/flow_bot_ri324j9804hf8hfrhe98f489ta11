function withTimeout(promise, timeoutMs, fallbackValue) {
  const ms = Math.max(1, Number(timeoutMs) || 0);
  const hasFallback = arguments.length >= 3;
  let timer = null;

  const timeoutPromise = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      if (hasFallback) {
        resolve(fallbackValue);
        return;
      }
      reject(new Error(`Operacao excedeu ${ms}ms`));
    }, ms);
  });

  return Promise.race([Promise.resolve(promise), timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

module.exports = { withTimeout };

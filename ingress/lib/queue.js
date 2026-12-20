/** Bounded in-process work queue with a concurrency limit, so a burst of webhooks cannot exhaust the DB pool. */
export function createQueue({ concurrency, maxQueued, onError }) {
  const pending = [];
  let running = 0;

  const next = () => {
    while (running < concurrency && pending.length) {
      const job = pending.shift();
      running += 1;
      Promise.resolve()
        .then(job)
        .catch(onError)
        .finally(() => { running -= 1; next(); });
    }
  };

  return {
    /** Returns false when the queue is full (caller should log; the webhook was already ACKed). */
    push(job) {
      if (pending.length >= maxQueued) return false;
      pending.push(job);
      next();
      return true;
    },
    size: () => pending.length + running
  };
}

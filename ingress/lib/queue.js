/** Bounded in-process work queue with a concurrency limit, so a burst of webhooks cannot exhaust the DB pool. */
export function createQueue({ concurrency, maxQueued, onError }) {
  const pending = [];
  let running = 0;
  const idleWaiters = [];

  const next = () => {
    while (running < concurrency && pending.length) {
      const job = pending.shift();
      running += 1;
      Promise.resolve()
        .then(job)
        .catch(onError)
        .finally(() => { 
          running -= 1;
          next();
          if (!running && !pending.length) idleWaiters.splice(0).forEach((resolve) => resolve());
        });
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
    /** Whether `count` more jobs fit. Checked before the ACK, so a full queue makes Meta deliver again later. */
    hasRoom: (count) => pending.length + count <= maxQueued,
    /** Resolves true once everything queued has finished, or false after timeoutMs. */
    async drain(timeoutMs) {
      if (!running && !pending.length) return true;
      let timer;
      const timeout = new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs, false); });
      const idle = new Promise((resolve) => { idleWaiters.push(() => resolve(true)); });
      const done = await Promise.race([idle, timeout]);
      clearTimeout(timer);
      return done;
    },
    size: () => pending.length + running
  };
}

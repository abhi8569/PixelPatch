/**
 * Token-bucket rate limiter with queuing.
 * Each service gets its own limiter instance with configurable rates.
 */
class RateLimiter {
  constructor(name, { maxTokens, refillRate, refillIntervalMs }) {
    this.name = name;
    this.maxTokens = maxTokens;
    this.tokens = maxTokens;
    this.refillRate = refillRate;
    this.refillIntervalMs = refillIntervalMs;
    this.queue = [];
    this.processing = false;

    // Refill tokens at the configured interval
    this._refillTimer = setInterval(() => {
      this.tokens = Math.min(this.maxTokens, this.tokens + this.refillRate);
      this._processQueue();
    }, this.refillIntervalMs);
  }

  /**
   * Execute an async function respecting the rate limit.
   * Returns a promise that resolves when the function completes.
   */
  async execute(fn) {
    return new Promise((resolve, reject) => {
      this.queue.push({ fn, resolve, reject });
      this._processQueue();
    });
  }

  async _processQueue() {
    if (this.processing) return;
    this.processing = true;

    while (this.queue.length > 0 && this.tokens >= 1) {
      this.tokens -= 1;
      const { fn, resolve, reject } = this.queue.shift();
      try {
        const result = await fn();
        resolve(result);
      } catch (err) {
        reject(err);
      }
    }

    this.processing = false;
  }

  destroy() {
    clearInterval(this._refillTimer);
  }
}

// Pre-configured limiters for each service
const limiters = {
  musicbrainz: new RateLimiter('MusicBrainz', {
    maxTokens: 1,
    refillRate: 1,
    refillIntervalMs: 1100, // ~1 req/sec
  }),
  itunes: new RateLimiter('iTunes', {
    maxTokens: 3,
    refillRate: 1,
    refillIntervalMs: 3200, // ~20 req/min
  }),
  deezer: new RateLimiter('Deezer', {
    maxTokens: 5,
    refillRate: 2,
    refillIntervalMs: 1000, // conservative ~10 req/5sec bursts
  }),
};

module.exports = { RateLimiter, limiters };

/** Fakes for the account tests: localStorage, a clock with timers, and the /api server. */

export class MemoryStorage {
  constructor(init = {}) {
    this.map = new Map(Object.entries(init));
    this.quota = Infinity; // total characters allowed (keys + values), like a browser's quota
    this.broken = false; // every call throws (storage turned off)
  }
  used(extraKey, extraValue) {
    let n = 0;
    for (const [k, v] of this.map) if (k !== extraKey) n += k.length + v.length;
    return n + (extraKey ? extraKey.length + extraValue.length : 0);
  }
  getItem(k) {
    if (this.broken) throw new Error('SecurityError');
    return this.map.has(k) ? this.map.get(k) : null;
  }
  setItem(k, v) {
    if (this.broken) throw new Error('SecurityError');
    v = String(v);
    if (this.used(k, v) > this.quota) {
      const e = new Error('The quota has been exceeded.');
      e.name = 'QuotaExceededError';
      throw e;
    }
    this.map.set(k, v);
  }
  removeItem(k) {
    if (this.broken) throw new Error('SecurityError');
    this.map.delete(k);
  }
  json(k) {
    return JSON.parse(this.map.get(k) ?? 'null');
  }
}

export class FakeClock {
  constructor(t = 1_000_000) {
    this.t = t;
    this.queue = [];
    this.id = 0;
    this.now = () => this.t;
    this.timers = {
      setTimeout: (fn, ms) => { const id = ++this.id; this.queue.push({ id, at: this.t + Math.max(0, ms), fn }); return id; },
      clearTimeout: (id) => { this.queue = this.queue.filter((q) => q.id !== id); },
    };
  }
  /** The delays of the timers waiting now (ms from now). */
  pending() {
    return this.queue.map((q) => q.at - this.t).sort((a, b) => a - b);
  }
  /** Moves time on, running timers as they fall due (and letting their promises settle). */
  async advance(ms) {
    const end = this.t + ms;
    for (;;) {
      this.queue.sort((a, b) => a.at - b.at);
      const next = this.queue[0];
      if (!next || next.at > end) break;
      this.queue.shift();
      this.t = next.at;
      next.fn();
      await settle();
    }
    this.t = end;
    await settle();
  }
}

export async function settle() {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
}

/**
 * A fake /api: `routes['PUT /api/save'] = (body, call) => ({ status, body })`, or a function
 * that throws to act like no network. Every call is kept in `calls`.
 */
export function fakeServer(routes = {}) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const key = `${init.method || 'GET'} ${url}`;
    const body = init.body ? JSON.parse(init.body) : undefined;
    const call = { key, body, init };
    calls.push(call);
    const route = routes[key];
    if (!route) return response(404, { error: 'not_found' });
    const r = await route(body, call);
    return response(r.status, r.body, r.headers);
  };
  return { fetch, calls, routes };
}

function response(status, body, headers = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (k) => headers[k] ?? null },
    json: async () => { if (body === undefined) throw new Error('no body'); return JSON.parse(JSON.stringify(body)); },
  };
}

export const offline = () => { throw new TypeError('Failed to fetch'); };

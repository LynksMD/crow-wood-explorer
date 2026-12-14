import { GRACE_MS } from '../../shared/protocol.js';

/**
 * The WebSocket link to a lobby. Reconnects by itself after a dropped connection (for up to
 * the server's 30 s grace period), keeping the same player slot via the private token.
 *
 * Events (on(type, fn)): any server message type ('welcome', 'pl', 'join', …) plus
 *   'status' ({ state: 'connecting' | 'online' | 'reconnecting' | 'closed', why })
 */
export class NetClient {
  constructor({ url, hello }) {
    this.url = url;
    this.hello = hello; // { name, character, token, create }
    this.handlers = new Map();
    this.ws = null;
    this.welcomed = false;
    this.closing = false;
    this.lostAt = 0;
    this.retry = 0;
  }

  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, []);
    this.handlers.get(type).push(fn);
    return this;
  }

  emit(type, msg) {
    for (const fn of this.handlers.get(type) || []) {
      try { fn(msg); } catch (err) { console.error(`[net] ${type} handler failed`, err); }
    }
  }

  connect() {
    this.emit('status', { state: this.welcomed ? 'reconnecting' : 'connecting' });
    let ws;
    try { ws = new WebSocket(this.url); } catch (err) {
      this.emit('status', { state: 'closed', why: `Couldn't reach the lobby server (${err.message})` });
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      ws.send(JSON.stringify({ t: 'hello', ...this.hello }));
    };
    ws.onmessage = (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      if (msg.t === 'welcome') {
        this.welcomed = true;
        this.lostAt = 0;
        this.hello.token = msg.token;
        this.hello.create = true; // when reconnecting, our slot may be the only one left
        this.emit('status', { state: 'online' });
      }
      if (msg.t === 'full' || msg.t === 'nolobby') this.closing = true;
      this.emit(msg.t, msg);
    };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.closing || e.code === 4001 /* opened elsewhere */) {
        this.emit('status', { state: 'closed', why: e.code === 4001 ? 'You joined this lobby from another tab.' : '' });
        return;
      }
      if (!this.welcomed) {
        this.emit('status', { state: 'closed', why: "Couldn't connect to the lobby server." });
        return;
      }
      // dropped: try again for as long as the server keeps our slot
      if (!this.lostAt) this.lostAt = Date.now();
      if (Date.now() - this.lostAt > GRACE_MS - 2000) {
        this.emit('status', { state: 'closed', why: 'Lost connection to the lobby.' });
        return;
      }
      const wait = Math.min(4000, 500 * 2 ** this.retry++);
      this.emit('status', { state: 'reconnecting' });
      this.retryTimer = setTimeout(() => this.connect(), wait);
    };
  }

  get open() {
    return this.ws?.readyState === WebSocket.OPEN && this.welcomed;
  }

  send(msg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  /** Leave on purpose: the slot is freed straight away. */
  close() {
    this.closing = true;
    clearTimeout(this.retryTimer);
    if (this.ws) {
      try { this.ws.close(1000, 'leave'); } catch { /* already closed */ }
    }
    this.ws = null;
  }
}

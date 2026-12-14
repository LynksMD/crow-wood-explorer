// Cloudflare Worker + Durable Objects: the free online host for lobbies (see docs/online.md).
//   /room/<code>  WebSocket into that lobby (one Durable Object per lobby code)
//   /health       "ok"
//   anything else the built game (dist/), served as static assets
import { DurableObject } from 'cloudflare:workers';
import { Room } from './room.js';
import { ROOM_CODE } from '../shared/protocol.js';

export class LobbyRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const store = env.PROFILES.get(env.PROFILES.idFromName('profiles'));
    this.room = new Room('lobby', {
      profiles: { load: (token) => store.load(token), save: (token, data) => store.save(token, data) },
      log: (...a) => console.log(...a),
    });
  }

  async fetch(request) {
    this.room.code = new URL(request.url).pathname.split('/').pop();
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    const conn = {
      send: (s) => server.send(s),
      close: (code, reason) => server.close(code, reason),
    };
    this.room.connect(conn);
    server.addEventListener('message', (e) => { if (typeof e.data === 'string') this.room.message(conn, e.data); });
    server.addEventListener('close', (e) => {
      // answer the close handshake, or the browser waits a long time before it can reconnect
      try { server.close(1000, 'bye'); } catch { /* already closed */ }
      this.room.disconnect(conn, e.code === 1000 && e.reason === 'leave');
    });
    server.addEventListener('error', () => this.room.disconnect(conn));
    return new Response(null, { status: 101, webSocket: client });
  }
}

/** Saved progress and equipped items, keyed by each player's private token. */
export class Profiles extends DurableObject {
  async load(token) {
    return (await this.ctx.storage.get(`p:${token}`)) ?? null;
  }

  async save(token, data) {
    await this.ctx.storage.put(`p:${token}`, data);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const m = url.pathname.match(/^\/room\/([A-Z0-9-]+)$/);
    if (m) {
      if (!ROOM_CODE.test(m[1])) return new Response('Bad lobby code', { status: 400 });
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
      return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(request);
    }
    if (url.pathname === '/health') return new Response('ok');
    return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
  },
};

// Local lobby server for testing online play: node server/dev.mjs  (or npm run server)
// Listens on http://localhost:8787 — the Vite dev server forwards /room/* and /api/* here.
// Saved progress goes to server/.data/profiles.json, accounts to server/.data/accounts.json.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room } from './room.js';
import { AccountService, MemoryStore, lobbyHeaders } from './accounts.js';
import { ROOM_CODE, parkClock } from '../shared/protocol.js';

const PORT = Number(process.env.PORT || 8787);
// PARK_CLOCK_AT=20:00: the park's clock (normally everyone's, from real time) reads that time of day when
// this server starts, so night can be tested online without waiting for it (tools/perf/onlinenight.mjs)
const at = /^(\d{1,2}):(\d{2})$/.exec(process.env.PARK_CLOCK_AT || '');
const clockShift = at ? ((+at[1] * 60 + +at[2]) - (parkClock(Date.now()) % 1440) + 1440) % 1440 : 0;
const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '.data');
const file = path.join(dataDir, 'profiles.json');
let store = {};
try { store = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first run */ }
let writeTimer = null;
// (a token claimed into an account is marked `x:<token>`, as in the Profiles DO in server/worker.js)
const profiles = {
  async load(token) { return store[`x:${token}`] ? { claimed: true } : store[token] ?? null; },
  async save(token, data) {
    if (store[`x:${token}`]) return;
    store[token] = data;
    clearTimeout(writeTimer);
    writeTimer = setTimeout(() => {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(store, null, 1));
    }, 200);
  },
};

// player accounts (server/accounts.js, docs/accounts.md), kept in a JSON file
const accountsFile = path.join(dataDir, 'accounts.json');
let accountsSnap = null;
try { accountsSnap = JSON.parse(fs.readFileSync(accountsFile, 'utf8')); } catch { /* first run */ }
let accountsTimer = null;
const accountStore = new MemoryStore({
  snapshot: accountsSnap,
  onChange: (snap) => {
    clearTimeout(accountsTimer);
    accountsTimer = setTimeout(() => {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(accountsFile, JSON.stringify(snap, null, 1));
    }, 200);
  },
});
const accounts = new AccountService({
  store: accountStore,
  // a guest's token profile, deleted as it's claimed into a new account
  legacy: { take: async (token) => { const d = store[token] ?? null; if (d) await profiles.save(token, undefined); store[`x:${token}`] = 1; return d; } },
  secureCookies: false, // (plain http here, also from a phone on the LAN)
  log: (...a) => console.log(...a),
});
const roomAccounts = { load: async (id) => accounts.loadProfile(id), save: async (id, profile) => accounts.saveProfile(id, profile) };

async function api(req, res) {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  headers.set('cf-connecting-ip', req.socket.remoteAddress || 'local'); // (what Cloudflare sets in production)
  const hasBody = !['GET', 'HEAD'].includes(req.method);
  const request = new Request(`http://${req.headers.host || 'localhost'}${req.url}`, {
    method: req.method, headers, ...(hasBody ? { body: Readable.toWeb(req), duplex: 'half' } : {}),
  });
  const out = await accounts.handle(request);
  const h = {};
  out.headers.forEach((v, k) => { if (k !== 'set-cookie') h[k] = v; });
  const cookies = out.headers.getSetCookie();
  if (cookies.length) h['set-cookie'] = cookies;
  res.writeHead(out.status, h);
  res.end(Buffer.from(await out.arrayBuffer()));
}

const rooms = new Map();
const roomFor = (code) => {
  if (!rooms.has(code)) {
    rooms.set(code, new Room(code, { profiles, accounts: roomAccounts, clockShift, log: (...a) => console.log(...a), onEmpty: () => rooms.delete(code) }));
  }
  return rooms.get(code);
};

const server = http.createServer((req, res) => {
  if ((req.url || '').startsWith('/api/')) {
    api(req, res).catch((err) => { console.log('api error', err); if (!res.headersSent) res.writeHead(500); res.end(); });
    return;
  }
  if (req.url === '/health') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(`ok ${rooms.size} lobbies`); }
  res.writeHead(404);
  res.end('Crow Wood lobby server: connect with a WebSocket to /room/<code>');
});
const wss = new WebSocketServer({ noServer: true, maxPayload: 8192 });
server.on('upgrade', (req, socket, head) => {
  const m = (req.url || '').match(/^\/room\/([A-Z0-9-]+)$/);
  if (!m || !ROOM_CODE.test(m[1])) { socket.destroy(); return; }
  // signed in? only from the session cookie, and only on a handshake from the game's own page (as server/worker.js)
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  lobbyHeaders(new Request(`http://${req.headers.host || 'localhost'}${req.url}`, { headers }), (t) => accounts.resolveSession(t))
    .catch(() => new Headers()).then((h) => wss.handleUpgrade(req, socket, head, (ws) => {
    const room = roomFor(m[1]);
    const conn = { send: (s) => ws.send(s), close: (code, reason) => ws.close(code, reason) };
    room.connect(conn, { accountId: h.get('x-account-id') });
    ws.on('message', (data, isBinary) => { if (!isBinary) room.message(conn, data.toString()); });
    ws.on('close', (code, reason) => room.disconnect(conn, code === 1000 && String(reason) === 'leave'));
    ws.on('error', () => room.disconnect(conn));
  }));
});
server.listen(PORT, () => console.log(`Lobby server on http://localhost:${PORT} (WebSocket /room/<code>)${at ? `, park clock at ${process.env.PARK_CLOCK_AT}` : ''}`));

// Local lobby server for testing online play: node server/dev.mjs  (or npm run server)
// Listens on http://localhost:8787 — the Vite dev server forwards /room/* here.
// Saved progress goes to server/.data/profiles.json.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room } from './room.js';
import { ROOM_CODE, parkClock } from '../shared/protocol.js';

const PORT = Number(process.env.PORT || 8787);
// PARK_CLOCK_AT=22:20: the park's clock (normally everyone's, from real time) reads that time of day when
// this server starts, so night can be tested online without waiting for it (tools/perf/onlinenight.mjs)
const at = /^(\d{1,2}):(\d{2})$/.exec(process.env.PARK_CLOCK_AT || '');
const clockShift = at ? ((+at[1] * 60 + +at[2]) - (parkClock(Date.now()) % 1440) + 1440) % 1440 : 0;
const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '.data');
const file = path.join(dataDir, 'profiles.json');
let store = {};
try { store = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first run */ }
let writeTimer = null;
const profiles = {
  async load(token) { return store[token] ?? null; },
  async save(token, data) {
    store[token] = data;
    clearTimeout(writeTimer);
    writeTimer = setTimeout(() => {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(store, null, 1));
    }, 200);
  },
};

const rooms = new Map();
const roomFor = (code) => {
  if (!rooms.has(code)) {
    rooms.set(code, new Room(code, { profiles, clockShift, log: (...a) => console.log(...a), onEmpty: () => rooms.delete(code) }));
  }
  return rooms.get(code);
};

const server = http.createServer((req, res) => {
  if (req.url === '/health') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(`ok ${rooms.size} lobbies`); }
  res.writeHead(404);
  res.end('Crow Wood lobby server: connect with a WebSocket to /room/<code>');
});
const wss = new WebSocketServer({ noServer: true, maxPayload: 8192 });
server.on('upgrade', (req, socket, head) => {
  const m = (req.url || '').match(/^\/room\/([A-Z0-9-]+)$/);
  if (!m || !ROOM_CODE.test(m[1])) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => {
    const room = roomFor(m[1]);
    const conn = { send: (s) => ws.send(s), close: (code, reason) => ws.close(code, reason) };
    room.connect(conn);
    ws.on('message', (data, isBinary) => { if (!isBinary) room.message(conn, data.toString()); });
    ws.on('close', (code, reason) => room.disconnect(conn, code === 1000 && String(reason) === 'leave'));
    ws.on('error', () => room.disconnect(conn));
  });
});
server.listen(PORT, () => console.log(`Lobby server on http://localhost:${PORT} (WebSocket /room/<code>)${at ? `, park clock at ${process.env.PARK_CLOCK_AT}` : ''}`));

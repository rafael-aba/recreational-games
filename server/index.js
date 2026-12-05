import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createAdmin } from './admin.js';
import { RoomManager, send } from './rooms.js';
import { GameError } from './util.js';

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

// The frontend is a handful of small files, so they are loaded once at startup.
const files = new Map(
  readdirSync(PUBLIC_DIR)
    .filter((name) => CONTENT_TYPES[extname(name)])
    .map((name) => [`/${name}`, { body: readFileSync(join(PUBLIC_DIR, name)), type: CONTENT_TYPES[extname(name)] }]),
);

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; connect-src 'self'; img-src 'self' data: https://*.wikimedia.org; style-src 'self'; script-src 'self'; frame-ancestors 'none'",
};

const rooms = new RoomManager();
const admin = createAdmin({ rooms, user: process.env.ADMIN_USER, password: process.env.ADMIN_PASSWORD });

const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
    return;
  }
  if (admin(req, res, pathname, SECURITY_HEADERS)) return;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  // Unknown paths fall back to the app, so room links like /?room=ABCD always work.
  const file = files.get(pathname) ?? files.get('/index.html');
  res.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'no-cache', ...SECURITY_HEADERS });
  res.end(req.method === 'HEAD' ? undefined : file.body);
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

wss.on('connection', (socket) => {
  socket.isAlive = true;
  socket.session = null; // { room, player } once joined
  socket.on('pong', () => (socket.isAlive = true));

  socket.on('message', (raw) => {
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      return send(socket, { type: 'error', code: 'unknownAction' });
    }
    try {
      handleMessage(socket, message);
    } catch (error) {
      if (error instanceof GameError) return send(socket, { type: 'error', code: error.code, params: error.params });
      console.error('Unexpected error handling', message?.type, error);
      send(socket, { type: 'error', code: 'serverError' });
    }
  });

  socket.on('close', () => {
    const session = socket.session;
    if (session) session.room.disconnect(session.player, socket);
  });
});

function handleMessage(socket, message) {
  if (socket.session) {
    const { room, player } = socket.session;
    return room.handle(player, message);
  }

  switch (message.type) {
    case 'create': {
      const room = rooms.create(message.language);
      try {
        return joinRoom(socket, room, room.addPlayer(message.name));
      } catch (error) {
        rooms.rooms.delete(room.code);
        throw error;
      }
    }
    case 'join': {
      const room = rooms.get(message.code);
      if (!room) throw new GameError('roomNotFound');
      return joinRoom(socket, room, room.addPlayer(message.name));
    }
    case 'resume': {
      const room = rooms.get(message.code);
      const player = room?.players.get(message.playerId);
      if (!player || player.token !== message.token) return send(socket, { type: 'resumeFailed' });
      return joinRoom(socket, room, player);
    }
    default:
      throw new GameError('unknownAction');
  }
}

function joinRoom(socket, room, player) {
  socket.session = { room, player };
  send(socket, { type: 'joined', code: room.code, playerId: player.id, token: player.token });
  room.connect(player, socket);
}

// Drop connections that stopped answering pings (closed laptops, flaky Wi-Fi), and forget idle rooms.
const heartbeat = setInterval(() => {
  for (const socket of wss.clients) {
    if (!socket.isAlive) {
      socket.terminate();
      continue;
    }
    socket.isAlive = false;
    socket.ping();
  }
  rooms.sweep();
}, 30_000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Recreational games listening on port ${PORT}`);
  console.log(process.env.ADMIN_USER && process.env.ADMIN_PASSWORD ? 'Admin page enabled at /admin' : 'Admin page disabled (set ADMIN_USER and ADMIN_PASSWORD to enable it)');
});

function shutdown(signal) {
  console.log(`Received ${signal}, shutting down.`);
  clearInterval(heartbeat);
  for (const socket of wss.clients) socket.close(1001, 'Server restarting');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

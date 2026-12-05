// Admin page at /admin, protected with HTTP Basic auth. Enabled only when both ADMIN_USER and
// ADMIN_PASSWORD are set. Lists open rooms and lets the admin close them.

import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ADMIN_DIR = fileURLToPath(new URL('../admin/', import.meta.url));
const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 15 * 60_000;

const files = {
  '/admin': { name: 'index.html', type: 'text/html; charset=utf-8' },
  '/admin/': { name: 'index.html', type: 'text/html; charset=utf-8' },
  '/admin/admin.js': { name: 'admin.js', type: 'text/javascript; charset=utf-8' },
};
for (const file of Object.values(files)) file.body ??= readFileSync(ADMIN_DIR + file.name);

const digest = (value) => createHash('sha256').update(String(value)).digest();

/** Compares Basic credentials in constant time. */
export function checkBasicAuth(header, user, password) {
  const match = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(header ?? '');
  if (!match) return false;
  const decoded = Buffer.from(match[1], 'base64').toString('utf8');
  const separator = decoded.indexOf(':');
  if (separator < 0) return false;
  const userOk = timingSafeEqual(digest(decoded.slice(0, separator)), digest(user));
  const passwordOk = timingSafeEqual(digest(decoded.slice(separator + 1)), digest(password));
  return userOk && passwordOk;
}

export function createAdmin({ rooms, user, password }) {
  const enabled = Boolean(user && password);
  const failures = new Map(); // ip -> { count, since }

  function tooManyFailures(ip) {
    const entry = failures.get(ip);
    if (!entry) return false;
    if (Date.now() - entry.since > FAILURE_WINDOW_MS) {
      failures.delete(ip);
      return false;
    }
    return entry.count >= MAX_FAILURES;
  }

  function recordFailure(ip) {
    const entry = failures.get(ip);
    if (!entry || Date.now() - entry.since > FAILURE_WINDOW_MS) failures.set(ip, { count: 1, since: Date.now() });
    else entry.count += 1;
  }

  function json(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(body));
  }

  /** Blocks cross-site form posts: the browser would otherwise attach the cached Basic credentials. */
  function sameOrigin(req) {
    if (req.headers['x-admin-request'] !== '1') return false;
    const origin = req.headers.origin;
    if (!origin) return true;
    try {
      return new URL(origin).host === req.headers.host;
    } catch {
      return false;
    }
  }

  /** Handles /admin requests. Returns false for paths that aren't admin paths. */
  return function handle(req, res, pathname, securityHeaders) {
    if (pathname !== '/admin' && !pathname.startsWith('/admin/')) return false;

    if (!enabled) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('The admin page is disabled. Set the ADMIN_USER and ADMIN_PASSWORD environment variables to enable it.');
      return true;
    }

    const ip = req.socket.remoteAddress ?? 'unknown';
    if (tooManyFailures(ip)) {
      res.writeHead(429, { 'Content-Type': 'text/plain', 'Retry-After': String(FAILURE_WINDOW_MS / 1000) });
      res.end('Too many failed logins. Try again in 15 minutes.');
      return true;
    }
    if (!checkBasicAuth(req.headers.authorization, user, password)) {
      if (req.headers.authorization) recordFailure(ip);
      res.writeHead(401, {
        'WWW-Authenticate': 'Basic realm="Game Night admin", charset="UTF-8"',
        'Content-Type': 'text/plain',
        'Cache-Control': 'no-store',
      });
      res.end('Login required.');
      return true;
    }

    const file = files[pathname];
    if (file && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'no-store', ...securityHeaders });
      res.end(file.body);
      return true;
    }

    if (pathname === '/admin/api/rooms' && req.method === 'GET') {
      json(res, 200, { rooms: rooms.summaries(), now: Date.now() });
      return true;
    }

    const close = /^\/admin\/api\/rooms\/([A-Za-z]{4})\/close$/.exec(pathname);
    if ((close || pathname === '/admin/api/close-all') && req.method === 'POST') {
      if (!sameOrigin(req)) {
        json(res, 403, { error: 'Cross-site request refused.' });
        return true;
      }
      if (close) {
        const ok = rooms.close(close[1]);
        console.log(`Admin closed room ${close[1].toUpperCase()}${ok ? '' : ' (already gone)'}`);
        json(res, ok ? 200 : 404, { closed: ok ? 1 : 0 });
      } else {
        const count = rooms.closeAll();
        console.log(`Admin closed all rooms (${count})`);
        json(res, 200, { closed: count });
      }
      return true;
    }

    json(res, 404, { error: 'Not found.' });
    return true;
  };
}

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { checkBasicAuth } from '../server/admin.js';

const PORT = 41000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const AUTH = `Basic ${Buffer.from('admin:s3cret').toString('base64')}`;
let server;

before(async () => {
  server = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT: String(PORT), ADMIN_USER: 'admin', ADMIN_PASSWORD: 's3cret' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${BASE}/healthz`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
});

after(() => server?.kill());

test('checkBasicAuth accepts only the exact credentials', () => {
  assert.ok(checkBasicAuth(AUTH, 'admin', 's3cret'));
  assert.ok(!checkBasicAuth(AUTH, 'admin', 's3cre'));
  assert.ok(!checkBasicAuth(`Basic ${Buffer.from('root:s3cret').toString('base64')}`, 'admin', 's3cret'));
  assert.ok(!checkBasicAuth(undefined, 'admin', 's3cret'));
  assert.ok(!checkBasicAuth('Bearer abc', 'admin', 's3cret'));
});

test('admin page requires login', async () => {
  const anonymous = await fetch(`${BASE}/admin`);
  assert.equal(anonymous.status, 401);
  assert.match(anonymous.headers.get('www-authenticate'), /Basic/);
  const wrong = await fetch(`${BASE}/admin`, { headers: { Authorization: `Basic ${Buffer.from('admin:nope').toString('base64')}` } });
  assert.equal(wrong.status, 401);
  const ok = await fetch(`${BASE}/admin`, { headers: { Authorization: AUTH } });
  assert.equal(ok.status, 200);
  assert.match(await ok.text(), /Admin/);
});

test('admin can close a room and its players are told', async () => {
  const socket = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  const messages = [];
  socket.on('message', (raw) => messages.push(JSON.parse(raw)));
  await new Promise((resolve) => socket.on('open', resolve));
  socket.send(JSON.stringify({ type: 'create', name: 'Ana' }));
  await new Promise((r) => setTimeout(r, 200));
  const code = messages.find((m) => m.type === 'joined').code;

  const list = await (await fetch(`${BASE}/admin/api/rooms`, { headers: { Authorization: AUTH } })).json();
  assert.ok(list.rooms.some((r) => r.code === code && r.players[0].name === 'Ana'));

  // Cross-site posts (no custom header, or a foreign Origin) are refused
  const csrf = await fetch(`${BASE}/admin/api/rooms/${code}/close`, { method: 'POST', headers: { Authorization: AUTH } });
  assert.equal(csrf.status, 403);
  const foreign = await fetch(`${BASE}/admin/api/rooms/${code}/close`, {
    method: 'POST',
    headers: { Authorization: AUTH, 'X-Admin-Request': '1', Origin: 'https://evil.example' },
  });
  assert.equal(foreign.status, 403);

  const closed = await fetch(`${BASE}/admin/api/rooms/${code}/close`, {
    method: 'POST',
    headers: { Authorization: AUTH, 'X-Admin-Request': '1' },
  });
  assert.equal(closed.status, 200);
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(messages.some((m) => m.type === 'roomClosed'));

  const after = await (await fetch(`${BASE}/admin/api/rooms`, { headers: { Authorization: AUTH } })).json();
  assert.ok(!after.rooms.some((r) => r.code === code));
  socket.close();
});

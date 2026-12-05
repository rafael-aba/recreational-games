// Admin page: lists open rooms and closes them. The browser sends the Basic auth credentials
// it was given when the page loaded, so API calls need no extra login.

const GAME_NAMES = { 'odd-one-out': 'Odd One Out', 'bluff-bank': 'Bluff Bank', 'who-am-i': 'Who Am I?' };
const LANGUAGES = { en: 'English', pt: 'Português (BR)' };
const REFRESH_MS = 5000;

const app = document.getElementById('app');
const toasts = document.getElementById('toasts');
let data = null;
let error = null;
let updatedAt = null;

const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function ago(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min ago`;
}

function toast(text, kind = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = text;
  toasts.append(el);
  setTimeout(() => el.classList.add('hide'), 3600);
  setTimeout(() => el.remove(), 4000);
}

async function api(path, method = 'GET') {
  // location.origin never contains user:password, which fetch() refuses (e.g. after opening http://user:pass@host/admin).
  const response = await fetch(location.origin + path, { method, headers: { 'X-Admin-Request': '1' }, cache: 'no-store' });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.json();
}

async function refresh() {
  try {
    data = await api('/admin/api/rooms');
    error = null;
    updatedAt = new Date();
  } catch (err) {
    error = err.message;
  }
  render();
}

function roomCard(room, now) {
  const status = room.playing
    ? `<strong>${esc(GAME_NAMES[room.gameId])}</strong> · round ${room.round} · ${esc(room.phase)}`
    : `In the lobby <span class="muted">(${esc(GAME_NAMES[room.gameId])} selected)</span>`;
  const online = room.players.filter((p) => p.connected).length;
  const players = room.players.length
    ? room.players
        .map(
          (p) =>
            `<span class="chip ${p.connected ? 'on' : ''}" title="${p.connected ? 'online' : 'away'}">${p.host ? '👑 ' : ''}${esc(p.name)}</span>`,
        )
        .join('')
    : '<span class="muted small">Nobody here</span>';
  return `
    <article class="card admin-room">
      <div class="admin-room-head">
        <span class="admin-code">${esc(room.code)}</span>
        <span class="chip">${esc(LANGUAGES[room.language] ?? room.language)}</span>
        <button class="btn ghost small danger" data-close="${esc(room.code)}">Close room</button>
      </div>
      <p>${status}</p>
      <p class="muted small">${online} of ${room.players.length} online · created ${ago(now - room.createdAt)} · last activity ${ago(now - room.lastActivity)}</p>
      <div class="chips">${players}</div>
    </article>`;
}

function render() {
  const icon = window.gameNightTheme.icon();
  const rooms = data?.rooms ?? [];
  const now = data ? data.now + (Date.now() - updatedAt) : Date.now();
  const online = rooms.reduce((sum, r) => sum + r.players.filter((p) => p.connected).length, 0);
  app.innerHTML = `
    <header class="topbar">
      <a class="brand" href="/"><span class="logo" aria-hidden="true">🎲</span> Game Night <span class="muted">· Admin</span></a>
      <div class="topbar-right">
        <button class="theme-btn" data-theme-toggle title="Switch theme" aria-label="Switch theme">${icon}</button>
      </div>
    </header>
    <main class="page">
      <section class="admin-summary">
        <div class="card stat"><span class="eyebrow">Open rooms</span><strong>${rooms.length}</strong></div>
        <div class="card stat"><span class="eyebrow">Players online</span><strong>${online}</strong></div>
        <div class="admin-actions">
          <span class="muted small">${error ? `<span class="error-text">Could not refresh: ${esc(error)}</span>` : updatedAt ? `Updated ${updatedAt.toLocaleTimeString()} · refreshes every 5s` : 'Loading…'}</span>
          <button class="btn ghost danger" data-close-all ${rooms.length ? '' : 'disabled'}>Close all rooms</button>
        </div>
      </section>
      ${
        rooms.length
          ? `<section class="admin-rooms">${rooms.map((room) => roomCard(room, now)).join('')}</section>`
          : `<section class="card center"><p class="muted">${data ? 'No open rooms right now.' : 'Loading rooms…'}</p></section>`
      }
    </main>`;
}

app.addEventListener('click', async (event) => {
  if (event.target.closest('[data-theme-toggle]')) {
    window.gameNightTheme.next();
    return render();
  }
  const close = event.target.closest('[data-close]');
  const closeAll = event.target.closest('[data-close-all]');
  try {
    if (close && confirm(`Close room ${close.dataset.close}? Everyone in it goes back to the home page.`)) {
      await api(`/admin/api/rooms/${close.dataset.close}/close`, 'POST');
      toast(`Room ${close.dataset.close} closed.`);
      await refresh();
    }
    if (closeAll && !closeAll.disabled && confirm('Close every open room? All players go back to the home page.')) {
      const { closed } = await api('/admin/api/close-all', 'POST');
      toast(`Closed ${closed} room${closed === 1 ? '' : 's'}.`);
      await refresh();
    }
  } catch (err) {
    toast(`Failed: ${err.message}`, 'error');
  }
});

render();
refresh();
setInterval(refresh, REFRESH_MS);

// Game Night client. The server sends this player's full view of the room after every change,
// and the page re-renders from it. Inputs keep their text across re-renders through `drafts`.

import { ERRORS, GAMES, LANGUAGE_NAMES, STRINGS } from './i18n.js';

const params = new URLSearchParams(location.search);
const store = {
  state: null,
  status: 'connecting', // connecting | online | offline | replaced
  pendingRoom: (params.get('room') || '').toUpperCase().slice(0, 4),
  homeLang: localStorage.getItem('game-night-lang') || (navigator.language?.toLowerCase().startsWith('pt') ? 'pt' : 'en'),
  drafts: {},
  lastSubmit: null,
  editingLie: false,
  selectedVote: null,
  busy: false,
};

const app = document.getElementById('app');
const toasts = document.getElementById('toasts');

// ---------------------------------------------------------------------------
// Language

const lang = () => (store.state?.language ?? store.homeLang) === 'pt' ? 'pt' : 'en';

function t(key, vars = {}) {
  let value = STRINGS[lang()][key] ?? STRINGS.en[key] ?? key;
  if (typeof value === 'function') value = value(vars.n);
  return value.replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '');
}

function errorText(code, vars = {}) {
  const text = ERRORS[lang()][code] ?? ERRORS.en[code] ?? ERRORS.en.unknownAction;
  return text.replace(/\{(\w+)\}/g, (_, name) => vars[name] ?? '');
}

const gameText = (gameId) => GAMES[gameId][lang()];

// ---------------------------------------------------------------------------
// Connection

let socket = null;
let retries = 0;

function connect() {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  socket = new WebSocket(`${protocol}//${location.host}/ws`);

  socket.addEventListener('open', () => {
    retries = 0;
    store.status = 'online';
    const session = loadSession();
    if (session) send({ type: 'resume', ...session });
    else render();
  });

  socket.addEventListener('message', (event) => onMessage(JSON.parse(event.data)));

  socket.addEventListener('close', (event) => {
    if (event.code === 4000) {
      store.status = 'replaced';
      render();
      return;
    }
    store.status = 'offline';
    render();
    setTimeout(connect, Math.min(500 * 2 ** retries++, 8000));
  });
}

function send(message) {
  if (socket?.readyState !== WebSocket.OPEN) {
    toast(t('notConnected'), 'error');
    return false;
  }
  socket.send(JSON.stringify(message));
  return true;
}

function onMessage(message) {
  switch (message.type) {
    case 'joined':
      saveSession({ code: message.code, playerId: message.playerId, token: message.token });
      setRoomInUrl(message.code);
      store.busy = false;
      break;
    case 'state': {
      const before = store.state?.game;
      const after = message.state.game;
      if (after?.round !== before?.round) store.editingLie = false;
      if (after?.round !== before?.round || after?.phase !== 'voting') store.selectedVote = null;
      store.state = message.state;
      store.lastSubmit = null;
      render();
      break;
    }
    case 'resumeFailed':
      clearSession();
      store.state = null;
      render();
      break;
    case 'kicked':
      leaveLocally();
      toast(t('kicked'), 'error');
      break;
    case 'left':
      leaveLocally();
      break;
    case 'roomClosed':
      leaveLocally();
      toast(t('roomClosed'), 'error');
      break;
    case 'error':
      store.busy = false;
      if (store.lastSubmit) {
        const { key, value } = store.lastSubmit;
        store.drafts[key] ??= value;
        store.lastSubmit = null;
        if (key.startsWith('lie-')) store.editingLie = true;
      }
      render();
      toast(errorText(message.code, message.params), 'error');
      break;
  }
}

function leaveLocally() {
  clearSession();
  store.state = null;
  store.pendingRoom = '';
  setRoomInUrl(null);
  render();
}

// One session per tab: sessionStorage survives reloads but lets you test with several tabs.
function loadSession() {
  try {
    return JSON.parse(sessionStorage.getItem('game-night-session'));
  } catch {
    return null;
  }
}
function saveSession(session) {
  sessionStorage.setItem('game-night-session', JSON.stringify(session));
}
function clearSession() {
  sessionStorage.removeItem('game-night-session');
}

function setRoomInUrl(code) {
  history.replaceState(null, '', code ? `/?room=${code}` : '/');
}

// ---------------------------------------------------------------------------
// Helpers

const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const me = () => store.state?.you;
const isHost = () => store.state && store.state.hostId === store.state.you;
const player = (id) => store.state?.players.find((p) => p.id === id);
const nameOf = (id) => (id === me() ? t('you') : player(id)?.name ?? t('someoneLeft'));
const plainName = (id) => player(id)?.name ?? t('someoneLeft');
const hostName = () => plainName(store.state.hostId);
const names = (ids) => ids.map((id) => esc(nameOf(id))).join(', ');

function avatarClass(id) {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return `av-${hash % 8}`;
}

function avatar(id, size = '') {
  const name = player(id)?.name ?? '?';
  return `<span class="avatar ${avatarClass(id)} ${size}" aria-hidden="true">${esc(name.slice(0, 1).toUpperCase())}</span>`;
}

const draftValue = (key) => esc(store.drafts[key] ?? '');

function toast(text, kind = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = text;
  toasts.append(el);
  setTimeout(() => el.classList.add('hide'), 3600);
  setTimeout(() => el.remove(), 4000);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // navigator.clipboard only works on HTTPS or localhost; fall back for plain-HTTP LAN setups.
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.className = 'offscreen';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

const inviteLink = () => `${location.origin}/?room=${store.state.code}`;

// ---------------------------------------------------------------------------
// Rendering

function render() {
  const active = document.activeElement;
  const focus = active?.id ? { id: active.id, start: active.selectionStart, end: active.selectionEnd } : null;

  document.documentElement.lang = lang() === 'pt' ? 'pt-BR' : 'en';
  document.title = t('brand');

  let html = header();
  if (store.status === 'replaced') html += replacedView();
  else if (!store.state) html += homeView();
  else if (!store.state.game) html += lobbyView();
  else html += gameView();
  app.innerHTML = html;
  app.className = store.state ? `accent-${GAMES[store.state.gameId].accent}` : '';

  const el = focus && document.getElementById(focus.id);
  if (el) {
    el.focus();
    if (typeof focus.start === 'number' && el.setSelectionRange) el.setSelectionRange(focus.start, focus.end);
  } else {
    app.querySelector('[data-autofocus]')?.focus();
  }
}

function header() {
  const s = store.state;
  const status =
    store.status === 'offline' || store.status === 'connecting'
      ? `<span class="conn ${store.status}">${t(store.status === 'offline' ? 'reconnecting' : 'connecting')}</span>`
      : '';
  const room = s
    ? `<button class="room-chip" data-action="copy-link" title="${esc(t('copyInvite'))}">
         <span class="label">${t('room')}</span> <strong>${esc(s.code)}</strong> <span class="copy-icon" aria-hidden="true">⧉</span>
       </button>`
    : '';
  const themeLabel = t(`theme_${window.gameNightTheme.get()}`);
  const theme = `<button class="theme-btn" data-action="theme" title="${esc(themeLabel)}" aria-label="${esc(themeLabel)}">${window.gameNightTheme.icon()}</button>`;
  return `
    <header class="topbar">
      <a class="brand" href="/" data-action="home"><span class="logo" aria-hidden="true">🎲</span> ${t('brand')}</a>
      <div class="topbar-right">${status}${room}${theme}</div>
    </header>`;
}

function replacedView() {
  return `
    <main class="page narrow">
      <section class="card center">
        <h1>${t('replacedTitle')}</h1>
        <p class="muted">${t('replacedText')}</p>
        <button class="btn primary" data-action="reconnect">${t('replacedButton')}</button>
      </section>
    </main>`;
}

function homeView() {
  const joining = Boolean(store.pendingRoom);
  const savedName = esc(store.drafts.name ?? localStorage.getItem('game-night-name') ?? '');
  const tiles = Object.entries(GAMES)
    .map(
      ([id, info]) => `
      <article class="game-tile accent-${info.accent}">
        <div class="game-icon" aria-hidden="true">${info.icon}</div>
        <h3>${esc(gameText(id).name)}</h3>
        <p>${esc(gameText(id).tagline)}</p>
      </article>`,
    )
    .join('');
  const languages = Object.entries(LANGUAGE_NAMES)
    .map(
      ([code, label]) =>
        `<button type="button" class="seg ${store.homeLang === code ? 'on' : ''}" data-action="set-lang" data-lang="${code}" aria-pressed="${store.homeLang === code}">${label}</button>`,
    )
    .join('');

  return `
    <main class="page">
      <section class="hero">
        <h1>${t('heroTitle')} <span class="hl">${t('heroHighlight')}</span></h1>
        <p class="lead">${t('heroLead')}</p>
      </section>

      <form class="card entry" data-form="enter" autocomplete="off">
        <label class="field">
          <span>${t('nickname')}</span>
          <input id="name" name="name" maxlength="20" required placeholder="${esc(t('nicknamePlaceholder'))}" value="${savedName}" data-draft="name" ${joining || !savedName ? 'data-autofocus' : ''} />
        </label>
        <div class="entry-actions">
          <div class="join-row">
            <label class="field code-field">
              <span>${t('roomCode')}</span>
              <input id="code" name="code" maxlength="4" placeholder="ABCD" value="${esc(store.drafts.code ?? store.pendingRoom)}" data-draft="code" class="code-input" />
            </label>
            <button class="btn ${joining ? 'primary' : ''}" type="submit" value="join" ${store.busy ? 'disabled' : ''}>${t('joinRoom')}</button>
          </div>
          <div class="or"><span>${t('or')}</span></div>
          <div class="field">
            <span>${t('gameLanguage')}</span>
            <div class="segmented" role="group" aria-label="${esc(t('gameLanguage'))}">${languages}</div>
          </div>
          <button class="btn ${joining ? '' : 'primary'} wide" type="submit" value="create" ${store.busy ? 'disabled' : ''}>${t('createRoom')}</button>
        </div>
      </form>

      <section class="tiles">${tiles}</section>
    </main>`;
}

// --- Lobby -----------------------------------------------------------------

function lobbyView() {
  const s = store.state;
  const host = isHost();
  const game = s.catalog.find((g) => g.id === s.gameId);
  const info = gameText(s.gameId);
  const connected = s.players.filter((p) => p.connected).length;
  const enough = connected >= game.minPlayers;

  const choices = s.catalog
    .map((g) => {
      const selected = g.id === s.gameId;
      return `
        <button class="game-choice accent-${GAMES[g.id].accent} ${selected ? 'selected' : ''}" data-action="select-game" data-id="${g.id}"
          ${host ? '' : 'disabled'} aria-pressed="${selected}">
          <span class="game-icon" aria-hidden="true">${GAMES[g.id].icon}</span>
          <span class="choice-text"><strong>${esc(gameText(g.id).name)}</strong><small>${esc(gameText(g.id).tagline)}</small></span>
        </button>`;
    })
    .join('');

  const languageSelect = host
    ? `<label class="field inline small-field"><span>${t('roomLanguage')}</span>
         <select id="room-language" data-room-language>${Object.entries(LANGUAGE_NAMES)
           .map(([code, label]) => `<option value="${code}" ${s.language === code ? 'selected' : ''}>${label}</option>`)
           .join('')}</select></label>`
    : '';

  const startArea = host
    ? `<button class="btn primary big" data-action="start" ${enough ? '' : 'disabled'}>${esc(t('start', { game: info.name }))}</button>
       ${enough ? '' : `<p class="muted small center">${t('needPlayers', { n: game.minPlayers })}</p>`}`
    : `<p class="waiting"><span class="dots" aria-hidden="true"></span> ${esc(t('waitingStart', { name: hostName() }))}</p>`;

  return `
    <main class="page layout">
      <div class="main-col">
        <section class="card invite">
          <div>
            <p class="eyebrow">${t('inviteTeam')}</p>
            <p class="room-code" aria-label="${esc(t('roomCode'))}">${[...s.code].map((c) => `<span>${esc(c)}</span>`).join('')}</p>
          </div>
          <div class="invite-actions">
            <input class="link-box" id="invite-link" readonly value="${esc(inviteLink())}" aria-label="${esc(t('inviteLink'))}" />
            <button class="btn" data-action="copy-link">${t('copyInvite')}</button>
          </div>
        </section>

        ${s.lastResults ? lastResultsView(s.lastResults) : ''}

        <section class="card">
          <div class="card-head">
            <h2>${host ? t('pickGame') : t('game')}</h2>
            ${languageSelect}
          </div>
          <div class="choices">${choices}</div>
        </section>

        <section class="card how-to accent-${GAMES[s.gameId].accent}">
          <h2>${esc(t('howToPlay', { game: info.name }))}</h2>
          <ol>${info.howTo.map((step) => `<li>${esc(step)}</li>`).join('')}</ol>
          ${settingsView(game, s.settings, host)}
        </section>

        <div class="start-area">${startArea}</div>
      </div>
      <aside class="side-col">
        ${playersCard()}
        <button class="btn ghost small leave" data-action="leave">${t('leaveRoom')}</button>
      </aside>
    </main>`;
}

function settingsView(game, values, host) {
  const parts = Object.entries(game.settings).map(([key, spec]) => {
    const label = t(`setting_${key}`);
    if (spec.type === 'multi') {
      const chosen = values[key] ?? [];
      if (!host) {
        const chips = chosen.map((o) => `<span class="chip on">${esc(spec.labels[o][lang()])}</span>`).join('');
        return `<div class="setting"><span class="setting-label">${label}</span><div class="chips">${chips}</div></div>`;
      }
      const boxes = spec.options
        .map(
          (o) => `
          <label class="check ${chosen.includes(o) ? 'on' : ''}">
            <input type="checkbox" id="setting-${key}-${o}" data-multi="${key}" value="${o}" ${chosen.includes(o) ? 'checked' : ''} />
            <span>${esc(spec.labels[o][lang()])}</span>
            <small>${t('characters', { n: spec.counts[o] })}</small>
          </label>`,
        )
        .join('');
      return `<div class="setting"><span class="setting-label">${label}</span><div class="checks">${boxes}</div></div>`;
    }
    const value = values[key];
    if (!host) return `<div class="setting"><span class="setting-label">${label}</span> <strong>${value}</strong></div>`;
    const options = spec.options.map((o) => `<option value="${o}" ${o === value ? 'selected' : ''}>${o}</option>`).join('');
    return `<label class="field inline"><span>${label}</span><select id="setting-${key}" data-setting="${key}">${options}</select></label>`;
  });
  return parts.length ? `<div class="settings">${parts.join('')}</div>` : '';
}

function lastResultsView(results) {
  const rows = results.scores
    .map((r, i) => `<li><span class="rank">${i + 1}</span><span class="name">${esc(r.name ?? t('someoneLeft'))}</span><span class="score">${r.score}</span></li>`)
    .join('');
  const winner = results.scores[0];
  return `
    <section class="card results">
      <p class="eyebrow">${esc(t('lastGame', { game: gameText(results.gameId).name, rounds: t('rounds', { n: results.rounds }) }))}</p>
      <h2>${winner && winner.score > 0 ? esc(t('wins', { name: winner.name })) : t('gameOver')}</h2>
      <ol class="final-scores">${rows}</ol>
    </section>`;
}

function playersCard() {
  const s = store.state;
  const host = isHost();
  const rows = s.players
    .map(
      (p) => `
      <li class="${p.connected ? '' : 'offline'}">
        ${avatar(p.id)}
        <span class="name">${esc(p.name)}${p.id === me() ? ` <em>${t('youTag')}</em>` : ''}</span>
        ${p.id === s.hostId ? `<span class="tag host">${t('hostTag')}</span>` : ''}
        ${p.connected ? '' : `<span class="tag">${t('awayTag')}</span>`}
        ${host && p.id !== me() ? `<button class="icon-btn" data-action="kick" data-id="${p.id}" title="${esc(t('remove', { name: p.name }))}" aria-label="${esc(t('remove', { name: p.name }))}">✕</button>` : ''}
      </li>`,
    )
    .join('');
  return `
    <section class="card players">
      <h2>${t('players')} <span class="count">${s.players.length}</span></h2>
      <ul class="player-list">${rows}</ul>
    </section>`;
}

// --- In game ---------------------------------------------------------------

function gameView() {
  const s = store.state;
  const g = s.game;
  const views = { 'odd-one-out': oddOneOutView, 'bluff-bank': bluffBankView, 'who-am-i': whoAmIView };
  return `
    <main class="page layout">
      <div class="main-col">
        ${views[s.gameId](g)}
        ${hostControls(g)}
      </div>
      <aside class="side-col">
        ${scoreboard(g)}
        <button class="btn ghost small leave" data-action="leave">${t('leaveRoom')}</button>
      </aside>
    </main>`;
}

function roundHeader(g, title, subtitle = '') {
  return `
    <div class="round-head">
      <span class="pill">${t('round', { n: g.round })}</span>
      <h1>${esc(title)}</h1>
      ${subtitle ? `<p class="muted">${esc(subtitle)}</p>` : ''}
    </div>`;
}

function hostControls(g) {
  const s = store.state;
  if (!isHost()) {
    return g.phase === 'reveal'
      ? `<p class="waiting"><span class="dots" aria-hidden="true"></span> ${esc(t('waitingNext', { name: hostName() }))}</p>`
      : '';
  }
  let skip = '';
  if (s.gameId === 'odd-one-out') {
    if (g.phase === 'clues' && g.currentTurn && g.currentTurn !== me()) skip = t('ooo_skipTurn', { name: plainName(g.currentTurn) });
    if (g.phase === 'voting') skip = t('closeVoting');
    if (g.phase === 'guess') skip = t('ooo_skipGuess');
  } else if (s.gameId === 'bluff-bank') {
    if (g.phase === 'writing') skip = t('bb_stopWriting');
    if (g.phase === 'voting') skip = t('closeVoting');
  } else if (g.phase !== 'reveal') {
    skip = t('wai_skip');
  }
  return `
    <section class="host-bar" aria-label="${esc(t('hostControls'))}">
      <span class="eyebrow">${t('hostControls')}</span>
      <div class="host-buttons">
        ${g.phase === 'reveal' ? `<button class="btn primary" data-action="next-round" data-autofocus>${t('nextRound')}</button>` : ''}
        ${skip ? `<button class="btn" data-action="skip">${esc(skip)}</button>` : ''}
        <button class="btn ghost danger" data-action="end-game">${t('endGame')}</button>
      </div>
    </section>`;
}

function scoreboard(g) {
  const s = store.state;
  let done = [];
  if (s.gameId === 'odd-one-out' && g.phase === 'voting') done = g.votedIds;
  if (s.gameId === 'bluff-bank') done = g.phase === 'writing' ? g.submittedIds : g.phase === 'voting' ? g.votedIds : [];
  const doneSet = new Set(done);
  const rows = g.scores
    .map(({ playerId, score }, i) => {
      const p = player(playerId);
      const delta = g.deltas?.[playerId];
      let status = '';
      if (g.currentTurn === playerId) status = `<span class="tag turn">${t('turnTag')}</span>`;
      else if (g.guesserId === playerId && g.phase !== 'reveal') status = `<span class="tag turn">${t('wai_guesserTag')}</span>`;
      else if (doneSet.has(playerId)) status = `<span class="tag done" title="${esc(t('doneTag'))}">✓</span>`;
      return `
        <li class="${p?.connected ? '' : 'offline'}">
          <span class="rank">${i + 1}</span>
          ${avatar(playerId)}
          <span class="name">${esc(p?.name)}${playerId === me() ? ` <em>${t('youTag')}</em>` : ''}</span>
          ${status}
          ${delta ? `<span class="delta">+${delta}</span>` : ''}
          <span class="score">${score}</span>
        </li>`;
    })
    .join('');
  return `
    <section class="card players">
      <h2>${t('scores')}</h2>
      <ul class="player-list scores">${rows}</ul>
    </section>`;
}

function progress(doneCount, total, key) {
  const pct = total ? Math.round((doneCount / total) * 100) : 0;
  return `
    <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${doneCount}">
      <div class="bar"><div class="fill w-${Math.min(100, Math.round(pct / 5) * 5)}"></div></div>
      <span class="muted small">${t(key, { done: doneCount, total })}</span>
    </div>`;
}

function deltasLine(deltas) {
  const entries = Object.entries(deltas ?? {}).filter(([, d]) => d > 0);
  if (!entries.length) return `<p class="muted small">${t('noPoints')}</p>`;
  return `<div class="deltas">${entries
    .sort((a, b) => b[1] - a[1])
    .map(([id, d]) => `<span class="delta-chip">${avatar(id, 'tiny')} ${esc(nameOf(id))} <strong>+${d}</strong></span>`)
    .join('')}</div>`;
}

// --- Odd One Out -------------------------------------------------------------

function oddOneOutView(g) {
  const titles = {
    clues: g.currentTurn === me() ? t('ooo_yourTurnTitle') : t('ooo_cluesTitle'),
    voting: t('ooo_votingTitle'),
    guess: t('ooo_guessTitle'),
    reveal: t('revealTitle'),
  };
  const subtitle = g.phase === 'clues' ? t('ooo_clueRound', { n: g.clueRound, total: g.clueRounds }) : '';

  const secret =
    g.phase === 'reveal'
      ? oooResult(g)
      : g.isParticipant
        ? `<section class="card secret">
             <p class="eyebrow">${t('ooo_secretWord')}</p>
             <p class="secret-word">${esc(g.yourWord)}</p>
             <p class="muted small">${t('ooo_secretHint')}</p>
           </section>`
        : `<section class="card secret watching"><p>${t('watching')}</p></section>`;

  return `${roundHeader(g, titles[g.phase], subtitle)}${secret}${oooAction(g)}${oooBoard(g)}`;
}

function oooAction(g) {
  if (g.phase === 'clues') {
    if (g.currentTurn === me()) {
      const key = `clue-${g.round}`;
      return `
        <form class="card action-card" data-form="clue" autocomplete="off">
          <label class="field">
            <span>${t('ooo_yourClue')}</span>
            <div class="input-row">
              <input id="clue-input" maxlength="24" data-draft="${key}" value="${draftValue(key)}" placeholder="${esc(t('ooo_cluePlaceholder'))}" data-autofocus required />
              <button class="btn primary" type="submit">${t('ooo_giveClue')}</button>
            </div>
          </label>
        </form>`;
    }
    return `<p class="waiting"><span class="dots" aria-hidden="true"></span> ${esc(t('ooo_thinking', { name: plainName(g.currentTurn) }))}</p>`;
  }
  if (g.phase === 'voting') {
    const voters = g.order.filter((id) => player(id)?.connected).length;
    let body;
    if (!g.isParticipant) body = `<p>${t('playersVoting')}</p>`;
    else if (g.yourVote) body = `<p>${esc(t('ooo_votedFor', { name: plainName(g.yourVote) }))}</p>`;
    else {
      const selected = store.selectedVote;
      body = `
        <p>${t('ooo_pickSuspect')}</p>
        <button class="btn primary wide confirm-vote" data-action="confirm-vote" ${selected ? '' : 'disabled'}>
          ${esc(selected ? t('ooo_confirmVote', { name: plainName(selected) }) : t('ooo_pickFirst'))}
        </button>`;
    }
    return `<section class="card action-card">${body}${progress(g.votedIds.length, voters, 'votedProgress')}</section>`;
  }
  if (g.phase === 'guess') {
    if (g.oddId === me()) {
      const key = `guess-${g.round}`;
      return `
        <form class="card action-card highlight" data-form="guess" autocomplete="off">
          <p>${esc(t('ooo_caughtYou', { word: g.yourWord }))}</p>
          <div class="input-row">
            <input id="guess-input" maxlength="40" data-draft="${key}" value="${draftValue(key)}" placeholder="${esc(t('ooo_guessPlaceholder'))}" data-autofocus required />
            <button class="btn primary" type="submit">${t('ooo_guess')}</button>
          </div>
        </form>`;
    }
    return `
      <section class="card action-card highlight">
        <p>${esc(t('ooo_othersWait', { name: plainName(g.oddId) }))}${g.majorityWord ? ` (<strong>${esc(g.majorityWord)}</strong>)` : ''}…</p>
      </section>`;
  }
  return '';
}

function oooBoard(g) {
  const tally = new Map((g.result?.tally ?? []).map((x) => [x.playerId, x.voters]));
  const canPick = g.phase === 'voting' && g.isParticipant && !g.yourVote;
  const cards = g.order
    .map((id) => {
      const clues = g.clues.filter((c) => c.playerId === id);
      const isTurn = g.currentTurn === id;
      const isOdd = g.oddId === id && g.phase === 'reveal';
      const voters = tally.get(id) ?? [];
      const voted = g.yourVote === id;
      const selected = voted || (canPick && store.selectedVote === id);
      const clickable = canPick && id !== me();
      const tag = clickable ? 'button' : 'div';
      const attrs = clickable ? `data-action="select-suspect" data-id="${id}" aria-pressed="${selected}"` : '';
      const clueList = clues.length
        ? clues.map((c) => `<span class="clue">${esc(c.text)}</span>`).join('')
        : `<span class="muted small">${isTurn ? t('ooo_thinkingShort') : t('ooo_noClue')}</span>`;
      let badge = '';
      if (isOdd) badge = `<span class="tag odd-tag">${t('ooo_oddTag')}</span>`;
      else if (voted) badge = `<span class="tag vote-tag">${t('yourVoteTag')}</span>`;
      else if (selected) badge = `<span class="tag vote-tag">${t('ooo_selectedTag')}</span>`;
      return `
        <${tag} class="suspect ${isTurn ? 'turn' : ''} ${selected ? 'selected' : ''} ${isOdd ? 'odd' : ''} ${clickable ? 'clickable' : ''} ${player(id)?.connected ? '' : 'offline'}" ${attrs}>
          <div class="suspect-head">
            ${avatar(id)}
            <span class="name">${esc(nameOf(id))}</span>
            ${badge}
          </div>
          <div class="clues">${clueList}</div>
          ${g.result && g.phase !== 'clues' ? `<div class="voters">${voters.length ? `${t('votes', { n: voters.length })}: ${names(voters)}` : t('ooo_noVotes')}</div>` : ''}
        </${tag}>`;
    })
    .join('');
  return `<section class="board">${cards}</section>`;
}

function oooResult(g) {
  const r = g.result;
  const self = g.oddId === me();
  const name = plainName(g.oddId);
  let headline;
  if (r.oddLeft) headline = t('ooo_oddLeft');
  else if (r.caught) headline = self ? t('ooo_caughtSelf') : t('ooo_caughtOther', { name });
  else headline = self ? t('ooo_escapedSelf') : t('ooo_escapedOther', { name });

  let guess = '';
  if (r.guess) guess = `<p>${esc(t(r.guessCorrect ? 'ooo_guessRight' : 'ooo_guessWrong', { name: nameOf(g.oddId), guess: r.guess }))}</p>`;
  return `
    <section class="card result-card ${r.caught ? 'good' : 'bad'}">
      <p class="result-headline">${esc(headline)}</p>
      <div class="word-compare">
        <div><span class="eyebrow">${t('ooo_everyoneElse')}</span><strong>${esc(g.majorityWord)}</strong></div>
        <div class="vs">vs</div>
        <div><span class="eyebrow">${esc(nameOf(g.oddId))}</span><strong>${esc(g.oddWord)}</strong></div>
      </div>
      ${guess}
      ${deltasLine(g.deltas)}
    </section>`;
}

// --- Bluff Bank --------------------------------------------------------------

function bluffBankView(g) {
  const titles = { writing: t('bb_writingTitle'), voting: t('bb_votingTitle'), reveal: t('revealTitle') };
  return `
    ${roundHeader(g, titles[g.phase])}
    <section class="card prompt-card">
      <p class="eyebrow">${t(`bb_cat_${g.prompt.category}`)}</p>
      <p class="prompt">${esc(g.prompt.question)}</p>
    </section>
    ${bluffAction(g)}`;
}

function bluffAction(g) {
  const online = g.participants.filter((id) => player(id)?.connected).length;

  if (g.phase === 'writing') {
    if (!g.isParticipant) {
      return `<section class="card action-card"><p>${t('watching')}</p>${progress(g.submittedIds.length, online, 'writtenProgress')}</section>`;
    }
    const key = `lie-${g.round}`;
    if (g.yourLie && !store.editingLie) {
      return `
        <section class="card action-card">
          <p class="eyebrow">${t('bb_yourFake')}</p>
          <p class="your-lie">“${esc(g.yourLie)}”</p>
          <button class="btn ghost small" data-action="edit-lie">${t('bb_changeIt')}</button>
          ${progress(g.submittedIds.length, online, 'writtenProgress')}
        </section>`;
    }
    return `
      <form class="card action-card" data-form="lie" autocomplete="off">
        <label class="field">
          <span>${t('bb_yourFake')}</span>
          <textarea id="lie-input" maxlength="80" rows="2" data-draft="${key}" placeholder="${esc(t('bb_placeholder'))}" data-autofocus required>${draftValue(key)}</textarea>
        </label>
        <div class="form-foot">
          <span class="muted small">${t('bb_tip')}</span>
          <button class="btn primary" type="submit">${g.yourLie ? t('bb_update') : t('bb_submit')}</button>
        </div>
        ${progress(g.submittedIds.length, online, 'writtenProgress')}
      </form>`;
  }

  const revealed = g.phase === 'reveal';
  const options = g.options
    .map((o) => {
      const selected = g.yourVote === o.id;
      const clickable = !revealed && g.isParticipant && !o.yours;
      const tag = clickable ? 'button' : 'div';
      let meta = '';
      if (o.yours && !revealed) meta = `<span class="tag">${t('bb_yourFakeTag')}</span>`;
      if (selected && !revealed) meta = `<span class="tag vote-tag">${t('yourVoteTag')}</span>`;
      let details = '';
      if (revealed) {
        const by = o.isTruth
          ? `<span class="truth-badge">${t('bb_realAnswer')}</span>`
          : `<span class="muted small">${t('bb_fakeBy', { names: o.authors.map((a) => esc(nameOf(a))).join(t('and')) })}</span>`;
        const fooled = o.voters.length
          ? `<span class="small">${t(o.isTruth ? 'bb_foundBy' : 'bb_fooled', { names: names(o.voters) })}</span>`
          : `<span class="muted small">${t(o.isTruth ? 'bb_nobodyFound' : 'bb_fooledNobody')}</span>`;
        details = `<div class="option-meta">${by}${fooled}</div>`;
      }
      return `
        <${tag} class="option ${selected ? 'selected' : ''} ${revealed && o.isTruth ? 'truth' : ''} ${clickable ? 'clickable' : ''}"
          ${clickable ? `data-action="pick" data-id="${o.id}" aria-pressed="${selected}"` : ''}>
          <span class="option-text">${esc(o.text)}</span>
          ${meta}
          ${details}
        </${tag}>`;
    })
    .join('');

  const voters = g.participants.filter((id) => player(id)?.connected).length;
  const head = revealed
    ? deltasLine(g.deltas)
    : g.isParticipant
      ? `<p>${g.yourVote ? t('bb_voteLocked') : t('bb_whichTrue')}</p>${progress(g.votedIds.length, voters, 'votedProgress')}`
      : `<p>${t('playersVoting')}</p>${progress(g.votedIds.length, voters, 'votedProgress')}`;
  return `
    <section class="card action-card">${head}</section>
    <section class="options">${options}</section>`;
}

// --- Who Am I ----------------------------------------------------------------

function whoAmIView(g) {
  const guesser = plainName(g.guesserId);
  let title;
  if (g.phase === 'reveal') title = t('revealTitle');
  else if (g.phase === 'lastGuess') title = t('wai_lastGuessTitle');
  else title = g.isGuesser ? t('wai_guesserTitle') : t('wai_answererTitle', { name: guesser });
  const subtitle = g.phase === 'reveal' ? '' : t('wai_questions', { used: g.questionsUsed, limit: g.questionLimit });

  let main;
  if (g.phase === 'reveal') main = waiReveal(g);
  else if (g.isGuesser) main = waiGuesser(g);
  else main = waiAnswerer(g);
  return `${roundHeader(g, title, subtitle)}${main}${waiLog(g)}`;
}

function characterCard(g, eyebrow) {
  const c = g.character;
  const categories = store.state.catalog.find((x) => x.id === 'who-am-i').settings.categories.labels;
  const picture = c.image
    ? `<img class="character-img" src="${esc(c.image)}" alt="${esc(c.name)}" referrerpolicy="no-referrer" />`
    : `<div class="character-img placeholder" aria-hidden="true">${esc(c.name.slice(0, 1))}</div>`;
  return `
    <section class="card character-card">
      ${picture}
      <div class="character-info">
        ${eyebrow ? `<p class="eyebrow">${esc(eyebrow)}</p>` : ''}
        <p class="character-name">${esc(c.name)}</p>
        <span class="chip on">${esc(categories[c.category][lang()])}</span>
      </div>
    </section>`;
}

function waiGuesser(g) {
  const last = g.phase === 'lastGuess';
  const askKey = `ask-${g.round}`;
  const guessKey = `who-${g.round}`;
  const ask = last
    ? ''
    : g.pending
      ? `<p class="waiting"><span class="dots" aria-hidden="true"></span> ${t('wai_waitingAnswer')}</p>`
      : `
        <form data-form="ask" autocomplete="off">
          <label class="field">
            <span>${t('wai_askLabel')}</span>
            <div class="input-row">
              <input id="ask-input" maxlength="120" data-draft="${askKey}" value="${draftValue(askKey)}" placeholder="${esc(t('wai_askPlaceholder'))}" />
              <button class="btn" type="submit">${t('wai_ask')}</button>
            </div>
          </label>
        </form>`;
  return `
    <section class="card mystery">
      <div class="mystery-mark" aria-hidden="true">?</div>
      <p>${last ? `<strong>${t('wai_lastGuessHint')}</strong>` : t('wai_guesserIntro')}</p>
    </section>
    <section class="card action-card ${last ? 'highlight' : ''}">
      ${ask}
      <form data-form="who" autocomplete="off" class="${ask ? 'spaced' : ''}">
        <label class="field">
          <span>${t('wai_guessLabel')}</span>
          <div class="input-row">
            <input id="who-input" maxlength="60" data-draft="${guessKey}" value="${draftValue(guessKey)}" placeholder="${esc(t('wai_guessPlaceholder'))}" ${last ? 'data-autofocus' : ''} />
            <button class="btn primary" type="submit">${t('wai_guess')}</button>
          </div>
        </label>
        <div class="form-foot">
          <span class="muted small">${t('wai_wrongCosts')}</span>
          <button class="btn ghost small danger" type="button" data-action="give-up">${t('wai_giveUp')}</button>
        </div>
      </form>
    </section>`;
}

function waiAnswerer(g) {
  const guesser = plainName(g.guesserId);
  let panel;
  if (g.phase === 'lastGuess') {
    panel = `<p>${esc(t('wai_lastGuessOthers', { name: guesser }))}</p>`;
  } else {
    const pending = g.pending ? g.log.at(-1) : null;
    const prompt = pending
      ? `<p class="eyebrow">${esc(t('wai_asks', { name: guesser }))}</p><p class="question">“${esc(pending.text)}”</p>`
      : `<p>${t('wai_spokenPrompt')}</p>`;
    panel = `
      ${prompt}
      <div class="answer-buttons">
        <button class="btn answer yes" data-action="answer" data-id="yes">${t('yes')}</button>
        <button class="btn answer no" data-action="answer" data-id="no">${t('no')}</button>
        <button class="btn answer maybe" data-action="answer" data-id="maybe">${t('maybe')}</button>
      </div>`;
  }
  return `
    ${characterCard(g, t('wai_theyAre', { name: guesser }))}
    <section class="card action-card ${g.pending ? 'highlight' : ''}">${panel}</section>`;
}

function waiReveal(g) {
  const r = g.result;
  const self = g.guesserId === me();
  const name = plainName(g.guesserId);
  let headline;
  if (r.reason === 'guesserLeft') headline = t('wai_guesserLeft');
  else if (r.guessed) headline = t(self ? 'wai_guessedSelf' : 'wai_guessedOther', { name, q: t('questionsN', { n: r.questions }) });
  else headline = t(self ? 'wai_failedSelf' : 'wai_failedOther', { name });
  return `
    <section class="card result-card ${r.guessed ? 'good' : 'bad'}">
      <p class="result-headline">${esc(headline)}</p>
      ${deltasLine(g.deltas)}
    </section>
    ${characterCard(g, '')}`;
}

function waiLog(g) {
  if (!g.log.length) return g.phase === 'reveal' ? '' : `<p class="muted small center">${t('wai_noLog')}</p>`;
  const canAccept = !g.isGuesser && g.phase !== 'reveal';
  const items = g.log
    .map((e, i) => {
      if (e.kind === 'guess') {
        const status = e.correct
          ? `<span class="answer-badge yes">${t('wai_right')}</span>`
          : `<span class="answer-badge no">${t('wai_wrong')}</span>`;
        const accept = canAccept && !e.correct ? `<button class="btn ghost small" data-action="accept" data-id="${i}">${t('wai_accept')}</button>` : '';
        return `<li class="log-guess"><span class="log-text">${esc(t('wai_guessEntry', { text: e.text }))}</span>${status}${accept}</li>`;
      }
      const text = e.text ? `“${esc(e.text)}”` : `<span class="muted">${t('wai_spokenQuestion')}</span>`;
      const answer = e.answer
        ? `<span class="answer-badge ${e.answer}">${t(e.answer)}</span><span class="muted small">${esc(nameOf(e.by))}</span>`
        : `<span class="muted small">${t('wai_waitingAnswer')}</span>`;
      return `<li><span class="log-text">${text}</span>${answer}</li>`;
    })
    .reverse()
    .join('');
  return `
    <section class="card log-card">
      <h2>${t('wai_log')}</h2>
      <ol class="log" reversed>${items}</ol>
    </section>`;
}

// ---------------------------------------------------------------------------
// Events

app.addEventListener('input', (event) => {
  const key = event.target.dataset?.draft;
  if (key) store.drafts[key] = event.target.value;
});

app.addEventListener('change', (event) => {
  const target = event.target;
  const key = target.dataset?.setting;
  if (key) send({ type: 'settings', settings: { ...store.state.settings, [key]: Number(target.value) } });

  const multi = target.dataset?.multi;
  if (multi) {
    const chosen = [...app.querySelectorAll(`[data-multi="${multi}"]:checked`)].map((el) => el.value);
    if (!chosen.length) {
      target.checked = true;
      toast(t('pickOneCategory'), 'error');
      return;
    }
    send({ type: 'settings', settings: { ...store.state.settings, [multi]: chosen } });
  }

  if (target.dataset?.roomLanguage !== undefined) send({ type: 'language', language: target.value });
});

app.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey) return;
  const target = event.target;
  if (target.id === 'lie-input') {
    event.preventDefault();
    target.form.requestSubmit();
  }
  if (target.id === 'name' || target.id === 'code') {
    event.preventDefault();
    enterRoom(document.getElementById('code').value.trim() ? 'join' : 'create');
  }
});

const FORM_ACTIONS = { clue: 'clue', guess: 'guess', lie: 'lie', ask: 'ask', who: 'guess' };

app.addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target;
  const kind = form.dataset.form;
  if (kind === 'enter') return enterRoom(event.submitter?.value ?? 'create');

  const input = form.querySelector('[data-draft]');
  const key = input.dataset.draft;
  const value = input.value.trim();
  if (!value) return;
  if (send({ type: 'game', action: FORM_ACTIONS[kind], text: value })) {
    store.lastSubmit = { key, value };
    delete store.drafts[key];
    if (kind === 'lie') store.editingLie = false;
    input.value = '';
  }
});

function enterRoom(intent) {
  const name = document.getElementById('name').value.trim();
  const code = document.getElementById('code').value.trim().toUpperCase();
  if (!name) {
    toast(errorText('emptyName'), 'error');
    document.getElementById('name').focus();
    return;
  }
  localStorage.setItem('game-night-name', name);
  if (intent === 'join') {
    if (code.length !== 4) {
      toast(t('codeLength'), 'error');
      document.getElementById('code').focus();
      return;
    }
    if (send({ type: 'join', code, name })) store.busy = true;
  } else if (send({ type: 'create', name, language: store.homeLang })) {
    store.busy = true;
  }
  render();
}

app.addEventListener('click', async (event) => {
  const el = event.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const { action, id } = el.dataset;
  switch (action) {
    case 'home':
      event.preventDefault();
      if (!store.state) {
        store.pendingRoom = '';
        setRoomInUrl(null);
        render();
      }
      break;
    case 'theme':
      window.gameNightTheme.next();
      render();
      break;
    case 'set-lang':
      store.homeLang = el.dataset.lang;
      localStorage.setItem('game-night-lang', store.homeLang);
      render();
      break;
    case 'copy-link':
      toast((await copyText(inviteLink())) ? t('copied') : t('copyFailed'));
      break;
    case 'select-game':
      send({ type: 'selectGame', gameId: id });
      break;
    case 'start':
      store.editingLie = false;
      send({ type: 'start' });
      break;
    case 'kick':
      if (confirm(t('confirmKick', { name: plainName(id) }))) send({ type: 'kick', playerId: id });
      break;
    case 'leave':
      if (confirm(t('confirmLeave'))) send({ type: 'leave' });
      break;
    case 'select-suspect':
      store.selectedVote = id;
      render();
      break;
    case 'confirm-vote':
      if (store.selectedVote) send({ type: 'game', action: 'vote', targetId: store.selectedVote });
      break;
    case 'pick':
      send({ type: 'game', action: 'vote', optionId: id });
      break;
    case 'answer':
      send({ type: 'game', action: 'answer', value: id });
      break;
    case 'accept':
      send({ type: 'game', action: 'accept', index: Number(id) });
      break;
    case 'give-up':
      if (confirm(t('wai_confirmGiveUp'))) send({ type: 'game', action: 'giveUp' });
      break;
    case 'skip':
      send({ type: 'game', action: 'skip' });
      break;
    case 'next-round':
      store.editingLie = false;
      send({ type: 'game', action: 'next' });
      break;
    case 'end-game':
      if (confirm(t('confirmEnd'))) send({ type: 'endGame' });
      break;
    case 'edit-lie':
      store.editingLie = true;
      store.drafts[`lie-${store.state.game.round}`] = store.state.game.yourLie;
      render();
      break;
    case 'reconnect':
      store.status = 'connecting';
      render();
      connect();
      break;
  }
});

render();
connect();

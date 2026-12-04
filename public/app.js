// Game Night client. The server sends this player's full view of the room after every change,
// and the page re-renders from it. Inputs keep their text across re-renders through `drafts`.

const GAME_INFO = {
  'odd-one-out': {
    accent: 'coral',
    icon: '🕵️',
    tagline: 'Everyone shares a secret word, except one player. Find the odd one out.',
    howTo: [
      'Everyone gets the same secret word, except one player who gets a similar one. Nobody knows who the odd one is, not even the odd one.',
      'Take turns giving a one-word clue about your word. Be vague enough not to give it away, but clear enough to prove you are not the odd one.',
      'Vote for who you think has the different word.',
      'Catch the odd one: +1 for each player who voted for them. If they escape, they get +3. If caught, they can still steal +2 by guessing everyone else’s word.',
    ],
  },
  'bluff-bank': {
    accent: 'teal',
    icon: '🃏',
    tagline: 'Invent fake answers to strange questions and fool your colleagues.',
    howTo: [
      'Everyone sees a strange question: an obscure word, an odd fact, a weird animal group name.',
      'Write a fake answer that sounds believable.',
      'All the fakes are mixed with the real answer. Vote for the one you think is true.',
      'Find the truth: +2. Each player who falls for your fake: +1.',
    ],
  },
};

const params = new URLSearchParams(location.search);
const store = {
  state: null,
  status: 'connecting', // connecting | online | offline | replaced
  pendingRoom: (params.get('room') || '').toUpperCase().slice(0, 4),
  drafts: {},
  lastSubmit: null,
  editingLie: false,
  busy: false,
};

const app = document.getElementById('app');
const toasts = document.getElementById('toasts');

// ---------------------------------------------------------------------------
// Connection

let socket = null;
let retries = 0;

function connect() {
  store.status = store.status === 'replaced' ? 'connecting' : store.status;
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
    const delay = Math.min(500 * 2 ** retries++, 8000);
    setTimeout(connect, delay);
  });
}

function send(message) {
  if (socket?.readyState !== WebSocket.OPEN) {
    toast('Not connected right now. Reconnecting…', 'error');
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
    case 'state':
      if (message.state.game?.round !== store.state?.game?.round) store.editingLie = false;
      store.state = message.state;
      store.lastSubmit = null;
      render();
      break;
    case 'resumeFailed':
      clearSession();
      store.state = null;
      render();
      break;
    case 'kicked':
      leaveLocally();
      toast('The host removed you from the room.', 'error');
      break;
    case 'left':
      leaveLocally();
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
      toast(message.message, 'error');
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
  const url = code ? `/?room=${code}` : '/';
  history.replaceState(null, '', url);
}

// ---------------------------------------------------------------------------
// Helpers

const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const me = () => store.state?.you;
const isHost = () => store.state && store.state.hostId === store.state.you;
const player = (id) => store.state?.players.find((p) => p.id === id);
const nameOf = (id) => (id === me() ? 'You' : player(id)?.name ?? 'Someone who left');
const plainName = (id) => player(id)?.name ?? 'Someone who left';
const hostName = () => plainName(store.state.hostId);

function avatarClass(id) {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return `av-${hash % 8}`;
}

function avatar(id, size = '') {
  const name = player(id)?.name ?? '?';
  return `<span class="avatar ${avatarClass(id)} ${size}" aria-hidden="true">${esc(name.slice(0, 1).toUpperCase())}</span>`;
}

function draftValue(key) {
  return esc(store.drafts[key] ?? '');
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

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

function inviteLink() {
  return `${location.origin}/?room=${store.state.code}`;
}

// ---------------------------------------------------------------------------
// Rendering

function render() {
  const active = document.activeElement;
  const focus = active?.id ? { id: active.id, start: active.selectionStart, end: active.selectionEnd } : null;

  let html = header();
  if (store.status === 'replaced') html += replacedView();
  else if (!store.state) html += homeView();
  else if (!store.state.game) html += lobbyView();
  else html += gameView();
  app.innerHTML = html;
  app.className = store.state ? `accent-${GAME_INFO[store.state.gameId]?.accent}` : '';

  if (focus) {
    const el = document.getElementById(focus.id);
    if (el) {
      el.focus();
      if (typeof focus.start === 'number' && el.setSelectionRange) el.setSelectionRange(focus.start, focus.end);
    }
  } else {
    app.querySelector('[data-autofocus]')?.focus();
  }
}

function header() {
  const s = store.state;
  const status =
    store.status === 'offline' || store.status === 'connecting'
      ? `<span class="conn ${store.status}">${store.status === 'offline' ? 'Reconnecting…' : 'Connecting…'}</span>`
      : '';
  const room = s
    ? `<button class="room-chip" data-action="copy-link" title="Copy invite link">
         <span class="label">Room</span> <strong>${esc(s.code)}</strong> <span class="copy-icon" aria-hidden="true">⧉</span>
       </button>`
    : '';
  return `
    <header class="topbar">
      <a class="brand" href="/" data-action="home"><span class="logo" aria-hidden="true">🎲</span> Game Night</a>
      <div class="topbar-right">${status}${room}</div>
    </header>`;
}

function replacedView() {
  return `
    <main class="page narrow">
      <section class="card center">
        <h1>Open in another tab</h1>
        <p class="muted">You joined this room from another tab or window, so this one was paused.</p>
        <button class="btn primary" data-action="reconnect">Play in this tab instead</button>
      </section>
    </main>`;
}

function homeView() {
  const joining = Boolean(store.pendingRoom);
  const savedName = esc(store.drafts.name ?? localStorage.getItem('game-night-name') ?? '');
  const games = Object.entries(GAME_INFO)
    .map(
      ([id, info]) => `
      <article class="game-tile accent-${info.accent}">
        <div class="game-icon" aria-hidden="true">${info.icon}</div>
        <h3>${esc(store.catalogTitles?.[id] ?? titleFor(id))}</h3>
        <p>${esc(info.tagline)}</p>
      </article>`,
    )
    .join('');

  return `
    <main class="page">
      <section class="hero">
        <h1>Party games for <span class="hl">remote teams</span></h1>
        <p class="lead">No sign-ups, no downloads. Create a room, drop the link in your call chat, and play from any browser.</p>
      </section>

      <form class="card entry" data-form="enter" autocomplete="off">
        <label class="field">
          <span>Your nickname</span>
          <input id="name" name="name" maxlength="20" required placeholder="e.g. Sam" value="${savedName}" data-draft="name" ${joining || !savedName ? 'data-autofocus' : ''} />
        </label>
        <div class="entry-actions">
          <div class="join-row">
            <label class="field code-field">
              <span>Room code</span>
              <input id="code" name="code" maxlength="4" placeholder="ABCD" value="${esc(store.drafts.code ?? store.pendingRoom)}" data-draft="code" class="code-input" />
            </label>
            <button class="btn ${joining ? 'primary' : ''}" type="submit" value="join" ${store.busy ? 'disabled' : ''}>Join room</button>
          </div>
          <div class="or"><span>or</span></div>
          <button class="btn ${joining ? '' : 'primary'} wide" type="submit" value="create" ${store.busy ? 'disabled' : ''}>Create a new room</button>
        </div>
      </form>

      <section class="tiles">${games}</section>
    </main>`;
}

function titleFor(gameId) {
  return store.state?.catalog.find((g) => g.id === gameId)?.title ?? (gameId === 'bluff-bank' ? 'Bluff Bank' : 'Odd One Out');
}

// --- Lobby -----------------------------------------------------------------

function lobbyView() {
  const s = store.state;
  const host = isHost();
  const game = s.catalog.find((g) => g.id === s.gameId);
  const info = GAME_INFO[s.gameId];
  const connected = s.players.filter((p) => p.connected).length;
  const enough = connected >= game.minPlayers;

  const choices = s.catalog
    .map((g) => {
      const gi = GAME_INFO[g.id];
      const selected = g.id === s.gameId;
      return `
        <button class="game-choice accent-${gi.accent} ${selected ? 'selected' : ''}" data-action="select-game" data-id="${g.id}"
          ${host ? '' : 'disabled'} aria-pressed="${selected}">
          <span class="game-icon" aria-hidden="true">${gi.icon}</span>
          <span class="choice-text"><strong>${esc(g.title)}</strong><small>${esc(gi.tagline)}</small></span>
        </button>`;
    })
    .join('');

  const settings = Object.entries(game.settings)
    .map(([key, spec]) => {
      const value = s.settings[key];
      if (!host) return `<p class="muted small">${esc(spec.label)}: <strong>${value}</strong></p>`;
      const options = spec.options.map((o) => `<option value="${o}" ${o === value ? 'selected' : ''}>${o}</option>`).join('');
      return `<label class="field inline"><span>${esc(spec.label)}</span><select id="setting-${key}" data-setting="${key}">${options}</select></label>`;
    })
    .join('');

  const startArea = host
    ? `<button class="btn primary big" data-action="start" ${enough ? '' : 'disabled'}>Start ${esc(game.title)}</button>
       ${enough ? '' : `<p class="muted small center">You need at least ${game.minPlayers} players online. Share the invite link!</p>`}`
    : `<p class="waiting"><span class="dots" aria-hidden="true"></span> Waiting for ${esc(hostName())} to start the game…</p>`;

  return `
    <main class="page layout">
      <div class="main-col">
        <section class="card invite">
          <div>
            <p class="eyebrow">Invite your team</p>
            <p class="room-code" aria-label="Room code">${[...s.code].map((c) => `<span>${esc(c)}</span>`).join('')}</p>
          </div>
          <div class="invite-actions">
            <input class="link-box" id="invite-link" readonly value="${esc(inviteLink())}" aria-label="Invite link" />
            <button class="btn" data-action="copy-link">Copy invite link</button>
          </div>
        </section>

        ${s.lastResults ? lastResultsView(s.lastResults) : ''}

        <section class="card">
          <h2>${host ? 'Pick a game' : 'Game'}</h2>
          <div class="choices">${choices}</div>
        </section>

        <section class="card how-to accent-${info.accent}">
          <h2>How to play ${esc(game.title)}</h2>
          <ol>${info.howTo.map((step) => `<li>${esc(step)}</li>`).join('')}</ol>
          ${settings ? `<div class="settings">${settings}</div>` : ''}
        </section>

        <div class="start-area">${startArea}</div>
      </div>
      <aside class="side-col">
        ${playersCard()}
        <button class="btn ghost small leave" data-action="leave">Leave room</button>
      </aside>
    </main>`;
}

function lastResultsView(results) {
  const rows = results.scores
    .map((r, i) => `<li><span class="rank">${i + 1}</span><span class="name">${esc(r.name ?? 'Someone who left')}</span><span class="score">${r.score}</span></li>`)
    .join('');
  const winner = results.scores[0];
  return `
    <section class="card results">
      <p class="eyebrow">Last game: ${esc(titleFor(results.gameId))} · ${plural(results.rounds, 'round')}</p>
      ${winner && winner.score > 0 ? `<h2>🏆 ${esc(winner.name)} wins!</h2>` : '<h2>Game over</h2>'}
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
        <span class="name">${esc(p.name)}${p.id === me() ? ' <em>(you)</em>' : ''}</span>
        ${p.id === s.hostId ? '<span class="tag host" title="Host">host</span>' : ''}
        ${p.connected ? '' : '<span class="tag">away</span>'}
        ${host && p.id !== me() ? `<button class="icon-btn" data-action="kick" data-id="${p.id}" title="Remove ${esc(p.name)}" aria-label="Remove ${esc(p.name)}">✕</button>` : ''}
      </li>`,
    )
    .join('');
  return `
    <section class="card players">
      <h2>Players <span class="count">${s.players.length}</span></h2>
      <ul class="player-list">${rows}</ul>
    </section>`;
}

// --- In game ---------------------------------------------------------------

function gameView() {
  const s = store.state;
  const g = s.game;
  const main = s.gameId === 'odd-one-out' ? oddOneOutView(g) : bluffBankView(g);
  return `
    <main class="page layout">
      <div class="main-col">
        ${main}
        ${hostControls(g)}
      </div>
      <aside class="side-col">
        ${scoreboard(g)}
        <button class="btn ghost small leave" data-action="leave">Leave room</button>
      </aside>
    </main>`;
}

function roundHeader(g, title, subtitle = '') {
  return `
    <div class="round-head">
      <span class="pill">Round ${g.round}</span>
      <h1>${title}</h1>
      ${subtitle ? `<p class="muted">${subtitle}</p>` : ''}
    </div>`;
}

function hostControls(g) {
  const s = store.state;
  if (!isHost()) {
    return g.phase === 'reveal'
      ? `<p class="waiting"><span class="dots" aria-hidden="true"></span> Waiting for ${esc(hostName())} to start the next round…</p>`
      : '';
  }
  let skip = '';
  if (s.gameId === 'odd-one-out') {
    if (g.phase === 'clues' && g.currentTurn) skip = g.currentTurn === me() ? '' : `Skip ${esc(plainName(g.currentTurn))}’s turn`;
    if (g.phase === 'voting') skip = 'Close voting now';
    if (g.phase === 'guess') skip = 'Skip the guess';
  } else {
    if (g.phase === 'writing') skip = 'Stop writing and start voting';
    if (g.phase === 'voting') skip = 'Close voting now';
  }
  return `
    <section class="host-bar" aria-label="Host controls">
      <span class="eyebrow">Host controls</span>
      <div class="host-buttons">
        ${g.phase === 'reveal' ? '<button class="btn primary" data-action="next-round" data-autofocus>Next round →</button>' : ''}
        ${skip ? `<button class="btn" data-action="skip">${skip}</button>` : ''}
        <button class="btn ghost danger" data-action="end-game">End game</button>
      </div>
    </section>`;
}

function scoreboard(g) {
  const s = store.state;
  const done = new Set(
    s.gameId === 'odd-one-out'
      ? g.phase === 'voting' ? g.votedIds : []
      : g.phase === 'writing' ? g.submittedIds : g.phase === 'voting' ? g.votedIds : [],
  );
  const showStatus = done.size > 0 || ['voting', 'writing'].includes(g.phase);
  const rows = g.scores
    .map(({ playerId, score }, i) => {
      const p = player(playerId);
      const delta = g.deltas?.[playerId];
      let status = '';
      if (g.currentTurn === playerId) status = '<span class="tag turn">turn</span>';
      else if (showStatus && done.has(playerId)) status = '<span class="tag done" title="Done">✓</span>';
      return `
        <li class="${p?.connected ? '' : 'offline'}">
          <span class="rank">${i + 1}</span>
          ${avatar(playerId)}
          <span class="name">${esc(p?.name)}${playerId === me() ? ' <em>(you)</em>' : ''}</span>
          ${status}
          ${delta ? `<span class="delta">+${delta}</span>` : ''}
          <span class="score">${score}</span>
        </li>`;
    })
    .join('');
  return `
    <section class="card players">
      <h2>Scores</h2>
      <ul class="player-list scores">${rows}</ul>
    </section>`;
}

function progress(doneCount, total, verb) {
  const pct = total ? Math.round((doneCount / total) * 100) : 0;
  return `
    <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${doneCount}">
      <div class="bar"><div class="fill w-${Math.round(pct / 5) * 5}"></div></div>
      <span class="muted small">${doneCount} of ${total} ${verb}</span>
    </div>`;
}

// --- Odd One Out -------------------------------------------------------------

function oddOneOutView(g) {
  const titles = {
    clues: g.currentTurn === me() ? 'Your turn to give a clue' : 'Clue time',
    voting: 'Who is the odd one out?',
    guess: 'Caught!',
    reveal: 'The reveal',
  };
  const subtitle =
    g.phase === 'clues' ? `Clue round ${g.clueRound} of ${g.clueRounds}. One word each, in turn.` : '';

  const secret =
    g.phase === 'reveal'
      ? oooResult(g)
      : g.isParticipant
        ? `<section class="card secret">
             <p class="eyebrow">Your secret word</p>
             <p class="secret-word">${esc(g.yourWord)}</p>
             <p class="muted small">One player has a slightly different word. It could be you!</p>
           </section>`
        : `<section class="card secret watching"><p>You joined mid-round, so you’re watching this one. You’ll be dealt in next round.</p></section>`;

  return `
    ${roundHeader(g, titles[g.phase], subtitle)}
    ${secret}
    ${oooAction(g)}
    ${oooBoard(g)}`;
}

function oooAction(g) {
  if (g.phase === 'clues') {
    if (g.currentTurn === me()) {
      const key = `clue-${g.round}`;
      return `
        <form class="card action-card" data-form="clue" autocomplete="off">
          <label class="field">
            <span>Your clue (one word)</span>
            <div class="input-row">
              <input id="clue-input" maxlength="24" data-draft="${key}" value="${draftValue(key)}" placeholder="Type a word…" data-autofocus required />
              <button class="btn primary" type="submit">Give clue</button>
            </div>
          </label>
        </form>`;
    }
    return `<p class="waiting"><span class="dots" aria-hidden="true"></span> ${esc(plainName(g.currentTurn))} is thinking of a clue…</p>`;
  }
  if (g.phase === 'voting') {
    const voters = g.order.filter((id) => player(id)?.connected).length;
    const prompt = g.isParticipant
      ? g.yourVote
        ? `You voted for <strong>${esc(plainName(g.yourVote))}</strong>. You can change your vote until everyone has voted.`
        : 'Read the clues, discuss on the call, then tap the player you suspect.'
      : 'Players are voting.';
    return `<section class="card action-card"><p>${prompt}</p>${progress(g.votedIds.length, voters, 'voted')}</section>`;
  }
  if (g.phase === 'guess') {
    if (g.oddId === me()) {
      const key = `guess-${g.round}`;
      return `
        <form class="card action-card highlight" data-form="guess" autocomplete="off">
          <p><strong>You were the odd one out, and they caught you!</strong> Your word was <strong>${esc(g.yourWord)}</strong>.
             Guess everyone else’s word to steal 2 points.</p>
          <div class="input-row">
            <input id="guess-input" maxlength="40" data-draft="${key}" value="${draftValue(key)}" placeholder="Their word was…" data-autofocus required />
            <button class="btn primary" type="submit">Guess</button>
          </div>
        </form>`;
    }
    return `
      <section class="card action-card highlight">
        <p><strong>${esc(plainName(g.oddId))}</strong> was the odd one out and got caught!
           Now they get one guess at the word everyone else had${g.majorityWord ? ` (<strong>${esc(g.majorityWord)}</strong>)` : ''}…</p>
      </section>`;
  }
  return '';
}

function oooBoard(g) {
  const tally = new Map((g.result?.tally ?? []).map((t) => [t.playerId, t.voters]));
  const canVote = g.phase === 'voting' && g.isParticipant;
  const cards = g.order
    .map((id) => {
      const clues = g.clues.filter((c) => c.playerId === id);
      const isTurn = g.currentTurn === id;
      const isOdd = g.oddId === id && g.phase === 'reveal';
      const voters = tally.get(id) ?? [];
      const selected = g.yourVote === id;
      const clickable = canVote && id !== me();
      const tag = clickable ? 'button' : 'div';
      const attrs = clickable ? `data-action="vote" data-id="${id}" aria-pressed="${selected}"` : '';
      const clueList = clues.length
        ? clues.map((c) => `<span class="clue">${esc(c.text)}</span>`).join('')
        : `<span class="muted small">${isTurn ? 'thinking…' : 'no clue yet'}</span>`;
      return `
        <${tag} class="suspect ${isTurn ? 'turn' : ''} ${selected ? 'selected' : ''} ${isOdd ? 'odd' : ''} ${clickable ? 'clickable' : ''} ${player(id)?.connected ? '' : 'offline'}" ${attrs}>
          <div class="suspect-head">
            ${avatar(id)}
            <span class="name">${esc(nameOf(id))}</span>
            ${isOdd ? '<span class="tag odd-tag">odd one</span>' : ''}
            ${selected ? '<span class="tag vote-tag">your vote</span>' : ''}
          </div>
          <div class="clues">${clueList}</div>
          ${g.result && g.phase !== 'clues' ? `<div class="voters">${voters.length ? `${plural(voters.length, 'vote')}: ${voters.map((v) => esc(nameOf(v))).join(', ')}` : 'No votes'}</div>` : ''}
        </${tag}>`;
    })
    .join('');
  return `<section class="board ${canVote ? 'voting' : ''}">${cards}</section>`;
}

function oooResult(g) {
  const r = g.result;
  const odd = esc(nameOf(g.oddId));
  let headline;
  if (r.oddLeft) headline = 'The odd one out left the game, so this round is a wash.';
  else if (r.caught) headline = `Caught! ${odd} ${g.oddId === me() ? 'were' : 'was'} the odd one out.`;
  else headline = `${odd} ${g.oddId === me() ? 'were' : 'was'} the odd one out, and got away with it!`;

  let guess = '';
  if (r.guess) {
    guess = r.guessCorrect
      ? `<p>${odd} guessed <strong>“${esc(r.guess)}”</strong>. Correct, +2 stolen!</p>`
      : `<p>${odd} guessed <strong>“${esc(r.guess)}”</strong>. Not quite.</p>`;
  }
  return `
    <section class="card result-card ${r.caught ? 'good' : 'bad'}">
      <p class="result-headline">${headline}</p>
      <div class="word-compare">
        <div><span class="eyebrow">Everyone else</span><strong>${esc(g.majorityWord)}</strong></div>
        <div class="vs">vs</div>
        <div><span class="eyebrow">${odd}</span><strong>${esc(g.oddWord)}</strong></div>
      </div>
      ${guess}
      ${deltasLine(g.deltas)}
    </section>`;
}

function deltasLine(deltas) {
  const entries = Object.entries(deltas ?? {}).filter(([, d]) => d > 0);
  if (!entries.length) return '<p class="muted small">No points this round.</p>';
  return `<div class="deltas">${entries
    .sort((a, b) => b[1] - a[1])
    .map(([id, d]) => `<span class="delta-chip">${avatar(id, 'tiny')} ${esc(nameOf(id))} <strong>+${d}</strong></span>`)
    .join('')}</div>`;
}

// --- Bluff Bank --------------------------------------------------------------

function bluffBankView(g) {
  const titles = { writing: 'Write a convincing fake', voting: 'Spot the real answer', reveal: 'The reveal' };
  return `
    ${roundHeader(g, titles[g.phase])}
    <section class="card prompt-card">
      <p class="eyebrow">${esc(g.prompt.category)}</p>
      <p class="prompt">${esc(g.prompt.question)}</p>
    </section>
    ${bluffAction(g)}`;
}

function bluffAction(g) {
  const online = g.participants.filter((id) => player(id)?.connected).length;

  if (g.phase === 'writing') {
    if (!g.isParticipant) {
      return `<section class="card action-card"><p>You joined mid-round, so you’re watching this one.</p>${progress(g.submittedIds.length, online, 'written')}</section>`;
    }
    const key = `lie-${g.round}`;
    if (g.yourLie && !store.editingLie) {
      return `
        <section class="card action-card">
          <p class="eyebrow">Your fake answer</p>
          <p class="your-lie">“${esc(g.yourLie)}”</p>
          <button class="btn ghost small" data-action="edit-lie">Change it</button>
          ${progress(g.submittedIds.length, online, 'written')}
        </section>`;
    }
    return `
      <form class="card action-card" data-form="lie" autocomplete="off">
        <label class="field">
          <span>Your fake answer</span>
          <textarea id="lie-input" maxlength="80" rows="2" data-draft="${key}" placeholder="Make it sound real…" data-autofocus required>${draftValue(key)}</textarea>
        </label>
        <div class="form-foot">
          <span class="muted small">Tip: match the style of a real answer. Press Enter to submit.</span>
          <button class="btn primary" type="submit">${g.yourLie ? 'Update fake' : 'Submit fake'}</button>
        </div>
        ${progress(g.submittedIds.length, online, 'written')}
      </form>`;
  }

  const revealed = g.phase === 'reveal';
  const options = g.options
    .map((o) => {
      const selected = g.yourVote === o.id;
      const clickable = !revealed && g.isParticipant && !o.yours;
      const tag = clickable ? 'button' : 'div';
      let meta = '';
      if (o.yours && !revealed) meta = '<span class="tag">your fake</span>';
      if (selected && !revealed) meta = '<span class="tag vote-tag">your vote</span>';
      let details = '';
      if (revealed) {
        const by = o.isTruth
          ? '<span class="truth-badge">Real answer</span>'
          : `<span class="muted small">Fake by ${o.authors.map((a) => esc(nameOf(a))).join(' & ')}</span>`;
        const fooled = o.voters.length
          ? `<span class="small">${o.isTruth ? 'Found by' : 'Fooled'}: ${o.voters.map((v) => esc(nameOf(v))).join(', ')}</span>`
          : `<span class="muted small">${o.isTruth ? 'Nobody found it!' : 'Fooled nobody'}</span>`;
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
      ? `<p>${g.yourVote ? 'Vote locked in. You can change it until everyone has voted.' : 'Which one is true? Tap it. (You can’t pick your own fake.)'}</p>${progress(g.votedIds.length, voters, 'voted')}`
      : `<p>Players are voting.</p>${progress(g.votedIds.length, voters, 'voted')}`;
  return `
    <section class="card action-card">${head}</section>
    <section class="options">${options}</section>`;
}

// ---------------------------------------------------------------------------
// Events

app.addEventListener('input', (event) => {
  const key = event.target.dataset?.draft;
  if (key) store.drafts[key] = event.target.value;
});

app.addEventListener('change', (event) => {
  const key = event.target.dataset?.setting;
  if (key) send({ type: 'settings', settings: { ...store.state.settings, [key]: Number(event.target.value) } });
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
    enterRoom(store.drafts.code ?? document.getElementById('code').value ? 'join' : 'create');
  }
});

app.addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target;
  const kind = form.dataset.form;
  if (kind === 'enter') return enterRoom(event.submitter?.value ?? 'create');

  const input = form.querySelector('[data-draft]');
  const key = input.dataset.draft;
  const value = input.value.trim();
  if (!value) return;
  const action = { clue: 'clue', guess: 'guess', lie: 'lie' }[kind];
  if (send({ type: 'game', action, text: value })) {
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
    toast('Pick a nickname first.', 'error');
    document.getElementById('name').focus();
    return;
  }
  localStorage.setItem('game-night-name', name);
  if (intent === 'join') {
    if (code.length !== 4) {
      toast('Room codes are 4 letters.', 'error');
      document.getElementById('code').focus();
      return;
    }
    if (send({ type: 'join', code, name })) store.busy = true;
  } else if (send({ type: 'create', name })) {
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
    case 'copy-link':
      toast((await copyText(inviteLink())) ? 'Invite link copied. Paste it in your call chat!' : 'Could not copy. Select the link and copy it manually.');
      break;
    case 'select-game':
      send({ type: 'selectGame', gameId: id });
      break;
    case 'start':
      store.editingLie = false;
      send({ type: 'start' });
      break;
    case 'kick':
      if (confirm(`Remove ${plainName(id)} from the room?`)) send({ type: 'kick', playerId: id });
      break;
    case 'leave':
      if (confirm('Leave this room?')) send({ type: 'leave' });
      break;
    case 'vote':
      send({ type: 'game', action: 'vote', targetId: id });
      break;
    case 'pick':
      send({ type: 'game', action: 'vote', optionId: id });
      break;
    case 'skip':
      send({ type: 'game', action: 'skip' });
      break;
    case 'next-round':
      store.editingLie = false;
      send({ type: 'game', action: 'next' });
      break;
    case 'end-game':
      if (confirm('End the game for everyone and show final scores?')) send({ type: 'endGame' });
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

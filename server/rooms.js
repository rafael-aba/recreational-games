import { GAMES, gameCatalog, sanitizeSettings } from './games/index.js';
import { GameError, cleanText, newId, roomCode } from './util.js';

const MAX_PLAYERS = 16;
const MAX_ROOMS = 500;
const HOST_GRACE_MS = 20_000;
const IDLE_ROOM_MS = 30 * 60_000;
const DEFAULT_GAME = 'odd-one-out';

export class RoomManager {
  constructor() {
    this.rooms = new Map();
  }

  create() {
    if (this.rooms.size >= MAX_ROOMS) throw new GameError('The server is full right now. Try again later.');
    let code;
    do code = roomCode();
    while (this.rooms.has(code));
    const room = new Room(code);
    this.rooms.set(code, room);
    return room;
  }

  get(code) {
    return this.rooms.get(String(code ?? '').trim().toUpperCase()) ?? null;
  }

  /** Forgets rooms where nobody has been connected for a while. */
  sweep(now = Date.now()) {
    for (const [code, room] of this.rooms) {
      const anyoneHere = [...room.players.values()].some((p) => p.connected);
      if (!anyoneHere && now - room.lastActivity > IDLE_ROOM_MS) {
        room.dispose();
        this.rooms.delete(code);
      }
    }
  }
}

export class Room {
  constructor(code) {
    this.code = code;
    this.players = new Map();
    this.hostId = null;
    this.gameId = DEFAULT_GAME;
    this.settings = Object.fromEntries([...GAMES.keys()].map((id) => [id, sanitizeSettings(id)]));
    this.game = null;
    this.lastResults = null;
    this.lastActivity = Date.now();
    this.hostTimer = null;
  }

  addPlayer(rawName) {
    const name = cleanText(rawName, 20);
    if (!name) throw new GameError('Pick a nickname first.');
    if (this.players.size >= MAX_PLAYERS) throw new GameError('This room is full.');
    const taken = [...this.players.values()].some((p) => p.name.toLowerCase() === name.toLowerCase());
    if (taken) throw new GameError('Someone in this room already has that name.');
    const player = { id: newId(), token: newId(), name, connected: false, socket: null };
    this.players.set(player.id, player);
    this.hostId ??= player.id;
    return player;
  }

  connect(player, socket) {
    if (player.socket && player.socket !== socket) {
      player.socket.session = null;
      player.socket.close(4000, 'Opened in another tab');
    }
    player.socket = socket;
    player.connected = true;
    if (player.id === this.hostId) this.clearHostTimer();
    this.lastActivity = Date.now();
    this.game?.playersChanged();
    this.broadcast();
  }

  disconnect(player, socket) {
    if (player.socket !== socket) return;
    player.socket = null;
    player.connected = false;
    this.lastActivity = Date.now();
    if (player.id === this.hostId) {
      this.clearHostTimer();
      this.hostTimer = setTimeout(() => {
        this.hostTimer = null;
        if (!this.players.get(this.hostId)?.connected) {
          this.passHost();
          this.broadcast();
        }
      }, HOST_GRACE_MS);
      this.hostTimer.unref?.();
    }
    this.game?.playersChanged();
    this.broadcast();
  }

  removePlayer(playerId) {
    const player = this.players.get(playerId);
    if (!player) return;
    this.players.delete(playerId);
    if (player.socket) player.socket.session = null;
    if (playerId === this.hostId) this.passHost();
    this.game?.playersChanged();
  }

  /** Gives host to the longest-present connected player (or anyone, if nobody is connected). */
  passHost() {
    this.clearHostTimer();
    const players = [...this.players.values()];
    const next = players.find((p) => p.connected && p.id !== this.hostId) ?? players.find((p) => p.id !== this.hostId);
    if (next) this.hostId = next.id;
    else if (!this.players.has(this.hostId)) this.hostId = null;
  }

  clearHostTimer() {
    if (this.hostTimer) clearTimeout(this.hostTimer);
    this.hostTimer = null;
  }

  dispose() {
    this.clearHostTimer();
  }

  handle(player, message) {
    const isHost = player.id === this.hostId;
    const requireHost = () => {
      if (!isHost) throw new GameError('Only the host can do that.');
    };
    this.lastActivity = Date.now();

    switch (message.type) {
      case 'selectGame': {
        requireHost();
        if (this.game) throw new GameError('Finish the current game first.');
        if (!GAMES.has(message.gameId)) throw new GameError('Unknown game.');
        this.gameId = message.gameId;
        break;
      }
      case 'settings': {
        requireHost();
        if (this.game) throw new GameError('Settings can only change in the lobby.');
        this.settings[this.gameId] = sanitizeSettings(this.gameId, message.settings);
        break;
      }
      case 'start': {
        requireHost();
        if (this.game) throw new GameError('A game is already running.');
        const Game = GAMES.get(this.gameId);
        this.game = new Game(this, this.settings[this.gameId]);
        this.lastResults = null;
        break;
      }
      case 'endGame': {
        requireHost();
        if (!this.game) throw new GameError('No game is running.');
        this.lastResults = {
          gameId: this.gameId,
          rounds: this.game.round,
          scores: this.game.scoreboard().map((s) => ({ name: this.players.get(s.playerId)?.name, score: s.score })),
        };
        this.game = null;
        break;
      }
      case 'kick': {
        requireHost();
        const target = this.players.get(message.playerId);
        if (!target) throw new GameError('That player is not here.');
        if (target.id === player.id) throw new GameError('You cannot kick yourself.');
        const socket = target.socket;
        this.removePlayer(target.id);
        if (socket) {
          send(socket, { type: 'kicked' });
          socket.close(4001, 'Removed by host');
        }
        break;
      }
      case 'leave': {
        const socket = player.socket;
        this.removePlayer(player.id);
        if (socket) send(socket, { type: 'left' });
        break;
      }
      case 'game': {
        if (!this.game) throw new GameError('No game is running.');
        this.game.handle(player.id, message.action, message, isHost);
        break;
      }
      default:
        throw new GameError('Unknown message.');
    }
    this.broadcast();
  }

  viewFor(playerId) {
    return {
      code: this.code,
      you: playerId,
      hostId: this.hostId,
      gameId: this.gameId,
      settings: this.settings[this.gameId],
      catalog: gameCatalog(),
      players: [...this.players.values()].map((p) => ({ id: p.id, name: p.name, connected: p.connected })),
      game: this.game ? this.game.viewFor(playerId) : null,
      lastResults: this.lastResults,
    };
  }

  broadcast() {
    for (const player of this.players.values()) {
      if (player.socket) send(player.socket, { type: 'state', state: this.viewFor(player.id) });
    }
  }
}

export function send(socket, message) {
  if (socket.readyState === 1) socket.send(JSON.stringify(message));
}

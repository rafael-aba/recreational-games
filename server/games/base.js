import { GameError } from '../util.js';

/**
 * Shared plumbing for games. A game is a state machine that lives inside a Room:
 *   handle(playerId, action, payload, isHost)  applies one player action (throws GameError when invalid)
 *   viewFor(playerId)                          returns what that player is allowed to see
 *   playersChanged()                           called when someone joins, leaves or (dis)connects
 */
export class BaseGame {
  constructor(room, settings) {
    this.room = room;
    this.settings = settings;
    this.scores = new Map();
    this.round = 0;
    this.lastDeltas = {};
  }

  isConnected(playerId) {
    return Boolean(this.room.players.get(playerId)?.connected);
  }

  inRoom(playerId) {
    return this.room.players.has(playerId);
  }

  connectedPlayerIds() {
    return [...this.room.players.values()].filter((p) => p.connected).map((p) => p.id);
  }

  addPoints(playerId, points) {
    if (!points) return;
    this.scores.set(playerId, (this.scores.get(playerId) ?? 0) + points);
    this.lastDeltas[playerId] = (this.lastDeltas[playerId] ?? 0) + points;
  }

  scoreboard() {
    return [...this.room.players.values()]
      .map((p) => ({ playerId: p.id, score: this.scores.get(p.id) ?? 0 }))
      .sort((a, b) => b.score - a.score);
  }

  requireHost(isHost) {
    if (!isHost) throw new GameError('Only the host can do that.');
  }

  requirePhase(...phases) {
    if (!phases.includes(this.phase)) throw new GameError('That is not possible right now.');
  }
}

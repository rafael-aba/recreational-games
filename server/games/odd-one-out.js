import { BaseGame } from './base.js';
import { WORD_PAIRS } from '../content/word-pairs.js';
import { GameError, cleanText, compact, normalize, pickUnused, randomIndex, roughlyEqual } from '../util.js';

const CLUE_PATTERN = /^[\p{L}\p{N}'’-]+$/u;

/**
 * Odd One Out: everyone gets the same secret word except one player, who gets a similar one
 * and doesn't know they're different. Players take turns giving one-word clues, then vote on
 * who the odd one is. If caught, the odd one can still steal points by guessing the majority word.
 *
 * Phases: clues → voting → (guess) → reveal
 */
export class OddOneOut extends BaseGame {
  static id = 'odd-one-out';
  static title = 'Odd One Out';
  static minPlayers = 3;
  static settings = {
    clueRounds: { label: 'Clue rounds per game round', options: [1, 2, 3], default: 2 },
  };

  constructor(room, settings) {
    super(room, settings);
    this.usedPairs = new Set();
    this.startRound();
  }

  startRound() {
    const connected = this.connectedPlayerIds();
    if (connected.length < OddOneOut.minPlayers) {
      throw new GameError(`You need at least ${OddOneOut.minPlayers} connected players.`);
    }
    this.round += 1;
    this.lastDeltas = {};
    const shift = (this.round - 1) % connected.length;
    this.order = [...connected.slice(shift), ...connected.slice(0, shift)];

    const pair = pickUnused(WORD_PAIRS, this.usedPairs);
    const flip = randomIndex(2);
    this.majorityWord = pair[flip];
    this.oddWord = pair[1 - flip];
    this.oddId = this.order[randomIndex(this.order.length)];

    this.phase = 'clues';
    this.clueRound = 1;
    this.turnIndex = 0;
    this.clues = [];
    this.votes = new Map();
    this.result = null;
    this.skipDisconnectedTurns();
  }

  wordFor(playerId) {
    if (!this.order.includes(playerId)) return null;
    return playerId === this.oddId ? this.oddWord : this.majorityWord;
  }

  get currentTurn() {
    return this.phase === 'clues' ? this.order[this.turnIndex] ?? null : null;
  }

  handle(playerId, action, payload, isHost) {
    switch (action) {
      case 'clue':
        return this.giveClue(playerId, payload?.text);
      case 'vote':
        return this.vote(playerId, payload?.targetId);
      case 'guess':
        return this.guess(playerId, payload?.text);
      case 'skip':
        this.requireHost(isHost);
        return this.skip();
      case 'next':
        this.requireHost(isHost);
        this.requirePhase('reveal');
        return this.startRound();
      default:
        throw new GameError('Unknown action.');
    }
  }

  giveClue(playerId, rawText) {
    this.requirePhase('clues');
    if (this.currentTurn !== playerId) throw new GameError('It is not your turn.');
    const text = cleanText(rawText, 24);
    if (!text) throw new GameError('Type a clue first.');
    if (!CLUE_PATTERN.test(text)) throw new GameError('Clues must be a single word.');
    if (this.revealsWord(text, this.wordFor(playerId))) {
      throw new GameError('Too close to your secret word. Try something sneakier!');
    }
    this.clues.push({ playerId, text, round: this.clueRound });
    this.advanceTurn();
  }

  revealsWord(clue, word) {
    if (roughlyEqual(clue, word)) return true;
    const c = compact(clue);
    if (c.length < 3) return false;
    return normalize(word)
      .split(' ')
      .filter((token) => token.length >= 3)
      .some((token) => c.includes(token) || (c.length >= 4 && token.includes(c)));
  }

  advanceTurn() {
    this.turnIndex += 1;
    this.skipDisconnectedTurns();
  }

  /** Moves past turns of players who are offline or gone, and into voting when clue rounds are done. */
  skipDisconnectedTurns() {
    for (;;) {
      if (this.turnIndex >= this.order.length) {
        this.turnIndex = 0;
        this.clueRound += 1;
      }
      if (this.clueRound > this.settings.clueRounds) {
        this.phase = 'voting';
        return;
      }
      if (!this.order.some((id) => this.isConnected(id))) {
        this.phase = 'voting';
        return;
      }
      if (this.isConnected(this.order[this.turnIndex])) return;
      this.turnIndex += 1;
    }
  }

  vote(playerId, targetId) {
    this.requirePhase('voting');
    if (!this.order.includes(playerId)) throw new GameError('You are watching this round.');
    if (!this.order.includes(targetId)) throw new GameError('Pick a player from this round.');
    if (targetId === playerId) throw new GameError('You cannot vote for yourself.');
    this.votes.set(playerId, targetId);
    this.checkVotingDone();
  }

  checkVotingDone() {
    if (this.phase !== 'voting') return;
    const waiting = this.order.filter((id) => this.isConnected(id) && !this.votes.has(id));
    if (waiting.length === 0) this.closeVoting();
  }

  closeVoting() {
    const tally = new Map(this.order.map((id) => [id, []]));
    for (const [voter, target] of this.votes) tally.get(target)?.push(voter);
    const top = Math.max(0, ...[...tally.values()].map((voters) => voters.length));
    const leaders = [...tally].filter(([, voters]) => voters.length === top).map(([id]) => id);
    const caught = top > 0 && leaders.length === 1 && leaders[0] === this.oddId;

    for (const voter of tally.get(this.oddId) ?? []) this.addPoints(voter, 1);
    if (!caught) this.addPoints(this.oddId, 3);

    this.result = {
      tally: [...tally].map(([playerId, voters]) => ({ playerId, voters })),
      caught,
      guess: null,
      guessCorrect: false,
      oddLeft: false,
    };
    this.phase = caught && this.isConnected(this.oddId) ? 'guess' : 'reveal';
  }

  guess(playerId, rawText) {
    this.requirePhase('guess');
    if (playerId !== this.oddId) throw new GameError('Only the odd one out can guess.');
    const text = cleanText(rawText, 40);
    if (!text) throw new GameError('Type your guess first.');
    this.result.guess = text;
    this.result.guessCorrect = roughlyEqual(text, this.majorityWord);
    if (this.result.guessCorrect) this.addPoints(this.oddId, 2);
    this.phase = 'reveal';
  }

  skip() {
    if (this.phase === 'clues') {
      this.advanceTurn();
    } else if (this.phase === 'voting') {
      this.closeVoting();
    } else if (this.phase === 'guess') {
      this.phase = 'reveal';
    } else {
      throw new GameError('Nothing to skip.');
    }
  }

  playersChanged() {
    if (this.phase === 'reveal') return;
    if (!this.inRoom(this.oddId)) {
      // The odd one left the room: nobody can win this round, so just reveal it.
      this.result ??= { tally: [], caught: false, guess: null, guessCorrect: false };
      this.result.oddLeft = true;
      this.phase = 'reveal';
      return;
    }
    this.order = this.order.filter((id) => this.inRoom(id));
    for (const [voter, target] of this.votes) {
      if (!this.inRoom(voter) || !this.inRoom(target)) this.votes.delete(voter);
    }
    if (this.phase === 'clues') {
      this.turnIndex = Math.min(this.turnIndex, this.order.length);
      this.skipDisconnectedTurns();
    }
    if (this.phase === 'voting') this.checkVotingDone();
    if (this.phase === 'guess' && !this.isConnected(this.oddId)) this.phase = 'reveal';
  }

  viewFor(playerId) {
    const revealed = this.phase === 'reveal';
    const oddKnown = this.phase === 'guess' || revealed;
    return {
      round: this.round,
      phase: this.phase,
      clueRounds: this.settings.clueRounds,
      clueRound: Math.min(this.clueRound, this.settings.clueRounds),
      order: this.order,
      currentTurn: this.currentTurn,
      isParticipant: this.order.includes(playerId),
      yourWord: this.wordFor(playerId),
      clues: this.clues,
      votedIds: [...this.votes.keys()],
      yourVote: this.votes.get(playerId) ?? null,
      oddId: oddKnown ? this.oddId : null,
      majorityWord: revealed || (oddKnown && playerId !== this.oddId) ? this.majorityWord : null,
      oddWord: revealed ? this.oddWord : null,
      result: oddKnown ? this.result : null,
      deltas: revealed ? this.lastDeltas : {},
      scores: this.scoreboard(),
    };
  }
}

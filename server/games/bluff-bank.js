import { BaseGame } from './base.js';
import { BLUFF_PROMPTS } from '../content/bluff-prompts.js';
import { GameError, cleanText, compact, newId, pickUnused, roughlyEqual, shuffle } from '../util.js';

const POINTS_FOR_TRUTH = 2;
const POINTS_PER_FOOLED = 1;

/**
 * Bluff Bank: everyone sees an obscure question and writes a convincing fake answer.
 * All fakes are mixed with the real answer, and everyone votes for what they think is true.
 * Finding the truth scores points, and so does every player you fool with your fake.
 *
 * Phases: writing → voting → reveal
 */
export class BluffBank extends BaseGame {
  static id = 'bluff-bank';
  static title = 'Bluff Bank';
  static minPlayers = 3;
  static settings = {};

  constructor(room, settings) {
    super(room, settings);
    this.usedPrompts = new Set();
    this.startRound();
  }

  startRound() {
    const connected = this.connectedPlayerIds();
    if (connected.length < BluffBank.minPlayers) {
      throw new GameError(`You need at least ${BluffBank.minPlayers} connected players.`);
    }
    this.round += 1;
    this.lastDeltas = {};
    this.participants = connected;
    this.prompt = pickUnused(BLUFF_PROMPTS, this.usedPrompts);
    this.lies = new Map();
    this.options = [];
    this.votes = new Map();
    this.phase = 'writing';
  }

  handle(playerId, action, payload, isHost) {
    switch (action) {
      case 'lie':
        return this.submitLie(playerId, payload?.text);
      case 'vote':
        return this.vote(playerId, payload?.optionId);
      case 'skip':
        this.requireHost(isHost);
        if (this.phase === 'writing') return this.openVoting();
        if (this.phase === 'voting') return this.reveal();
        throw new GameError('Nothing to skip.');
      case 'next':
        this.requireHost(isHost);
        this.requirePhase('reveal');
        return this.startRound();
      default:
        throw new GameError('Unknown action.');
    }
  }

  isTruth(text) {
    return [this.prompt.answer, ...this.prompt.alt].some((answer) => roughlyEqual(text, answer));
  }

  submitLie(playerId, rawText) {
    this.requirePhase('writing');
    if (!this.participants.includes(playerId)) throw new GameError('You are watching this round.');
    const text = cleanText(rawText, 80);
    if (!text) throw new GameError('Write a fake answer first.');
    if (this.isTruth(text)) {
      throw new GameError('Whoa, that’s actually (close to) the real answer! Write a different fake.');
    }
    this.lies.set(playerId, text);
    this.checkWritingDone();
  }

  checkWritingDone() {
    if (this.phase !== 'writing') return;
    const waiting = this.participants.filter((id) => this.isConnected(id) && !this.lies.has(id));
    if (waiting.length === 0) this.openVoting();
  }

  openVoting() {
    // Identical fakes are merged into one option credited to every author.
    const byText = new Map();
    for (const [playerId, text] of this.lies) {
      const key = compact(text);
      if (!byText.has(key)) byText.set(key, { id: newId(), text, authors: [], isTruth: false });
      byText.get(key).authors.push(playerId);
    }
    const truth = { id: newId(), text: this.prompt.answer, authors: [], isTruth: true };
    this.options = shuffle([...byText.values(), truth]);
    this.phase = 'voting';
    this.checkVotingDone();
  }

  vote(playerId, optionId) {
    this.requirePhase('voting');
    if (!this.participants.includes(playerId)) throw new GameError('You are watching this round.');
    const option = this.options.find((o) => o.id === optionId);
    if (!option) throw new GameError('Pick one of the answers.');
    if (option.authors.includes(playerId)) throw new GameError('You cannot vote for your own fake!');
    this.votes.set(playerId, optionId);
    this.checkVotingDone();
  }

  /** Players who can still vote: connected, and with at least one option that isn't theirs. */
  canVote(playerId) {
    return this.isConnected(playerId) && this.options.some((o) => !o.authors.includes(playerId));
  }

  checkVotingDone() {
    if (this.phase !== 'voting') return;
    const waiting = this.participants.filter((id) => this.canVote(id) && !this.votes.has(id));
    if (waiting.length === 0) this.reveal();
  }

  reveal() {
    for (const [voter, optionId] of this.votes) {
      const option = this.options.find((o) => o.id === optionId);
      if (option.isTruth) this.addPoints(voter, POINTS_FOR_TRUTH);
      for (const author of option.authors) this.addPoints(author, POINTS_PER_FOOLED);
    }
    this.phase = 'reveal';
  }

  playersChanged() {
    this.participants = this.participants.filter((id) => this.inRoom(id));
    for (const voter of this.votes.keys()) if (!this.inRoom(voter)) this.votes.delete(voter);
    if (this.phase === 'writing') this.checkWritingDone();
    if (this.phase === 'voting') this.checkVotingDone();
  }

  viewFor(playerId) {
    const revealed = this.phase === 'reveal';
    const voters = (optionId) => [...this.votes].filter(([, id]) => id === optionId).map(([voter]) => voter);
    return {
      round: this.round,
      phase: this.phase,
      prompt: { category: this.prompt.category, question: this.prompt.question },
      isParticipant: this.participants.includes(playerId),
      participants: this.participants,
      submittedIds: [...this.lies.keys()],
      yourLie: this.lies.get(playerId) ?? null,
      options: this.options.map((o) => ({
        id: o.id,
        text: o.text,
        yours: o.authors.includes(playerId),
        ...(revealed ? { isTruth: o.isTruth, authors: o.authors, voters: voters(o.id) } : {}),
      })),
      votedIds: [...this.votes.keys()],
      yourVote: this.votes.get(playerId) ?? null,
      deltas: revealed ? this.lastDeltas : {},
      scores: this.scoreboard(),
    };
  }
}

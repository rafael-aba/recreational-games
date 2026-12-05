import { BaseGame } from './base.js';
import { CATEGORIES, CHARACTERS, wikiTitle } from '../content/characters.js';
import { characterImage } from '../images.js';
import { GameError, cleanText, compact, pickUnused, roughlyEqual } from '../util.js';

const ANSWERS = ['yes', 'no', 'maybe'];
const SAME_QUESTION_MS = 3000;

/**
 * Who Am I: one player (the guesser) doesn't know which character they are. Everyone else sees
 * the character and answers the guesser's yes/no questions, until the guesser names them.
 *
 * Questions can be typed in the app, or asked out loud on the call: in that case answerers just
 * press Yes / No / Sort of, and each press counts as one question.
 *
 * Phases: asking → (lastGuess, once the question limit is reached) → reveal
 */
export class WhoAmI extends BaseGame {
  static id = 'who-am-i';
  static minPlayers = 2;
  static settings = {
    questionLimit: { options: [10, 20, 30], default: 20 },
    categories: {
      type: 'multi',
      options: CATEGORIES.map((c) => c.id),
      labels: Object.fromEntries(CATEGORIES.map((c) => [c.id, { en: c.en, pt: c.pt }])),
      counts: Object.fromEntries(CATEGORIES.map((c) => [c.id, CHARACTERS[c.id].length])),
      default: CATEGORIES.map((c) => c.id),
    },
  };

  constructor(room, settings) {
    super(room, settings);
    this.pool = settings.categories.flatMap((category) =>
      CHARACTERS[category].map((character) => ({ ...character, category })),
    );
    if (!this.pool.length) throw new GameError('noCategories');
    this.used = new Set();
    this.guesserId = null;
    this.startRound();
  }

  startRound() {
    const connected = this.connectedPlayerIds();
    if (connected.length < WhoAmI.minPlayers) throw new GameError('minPlayers', { n: WhoAmI.minPlayers });
    this.round += 1;
    this.lastDeltas = {};

    // Everyone takes a turn as the guesser, in the order they joined the room.
    const previous = connected.indexOf(this.guesserId);
    this.guesserId = connected[(previous + 1) % connected.length];

    this.character = pickUnused(this.pool, this.used);
    this.image = null;
    this.log = [];
    this.result = null;
    this.phase = 'asking';

    const round = this.round;
    characterImage(wikiTitle(this.character)).then((url) => {
      if (url && this.round === round && this.room.game === this) {
        this.image = url;
        this.room.broadcast();
      }
    });
  }

  get questionsUsed() {
    return this.log.filter((e) => e.kind === 'question' || (e.kind === 'guess' && !e.correct)).length;
  }

  get pendingQuestion() {
    const last = this.log.at(-1);
    return last?.kind === 'question' && last.answer === null ? last : null;
  }

  handle(playerId, action, payload, isHost) {
    switch (action) {
      case 'ask':
        return this.ask(playerId, payload?.text);
      case 'answer':
        return this.answer(playerId, payload?.value);
      case 'guess':
        return this.guess(playerId, payload?.text);
      case 'accept':
        return this.accept(playerId, payload?.index);
      case 'giveUp':
        this.requirePhase('asking', 'lastGuess');
        if (playerId !== this.guesserId) throw new GameError('guesserOnly');
        return this.finish(false);
      case 'skip':
        this.requireHost(isHost);
        this.requirePhase('asking', 'lastGuess');
        return this.finish(false);
      case 'next':
        this.requireHost(isHost);
        this.requirePhase('reveal');
        return this.startRound();
      default:
        throw new GameError('unknownAction');
    }
  }

  ask(playerId, rawText) {
    this.requirePhase('asking');
    if (playerId !== this.guesserId) throw new GameError('guesserOnly');
    const text = cleanText(rawText, 120);
    if (!text) throw new GameError('emptyText');
    if (this.pendingQuestion) throw new GameError('waitAnswer');
    this.log.push({ kind: 'question', text, answer: null, by: null, at: Date.now() });
  }

  answer(playerId, value) {
    this.requirePhase('asking');
    if (playerId === this.guesserId) throw new GameError('notGuesser');
    if (!ANSWERS.includes(value)) throw new GameError('unknownAction');

    const now = Date.now();
    const pending = this.pendingQuestion;
    if (pending) {
      Object.assign(pending, { answer: value, by: playerId, answeredAt: now });
    } else {
      // Several answerers often press at once: an answer right after another one is for the same question.
      const last = this.log.at(-1);
      if (last?.kind === 'question' && now - last.answeredAt < SAME_QUESTION_MS) return;
      // Otherwise it answers a question asked out loud on the call.
      this.log.push({ kind: 'question', text: null, answer: value, by: playerId, at: now, answeredAt: now });
    }
    this.checkLimit();
  }

  guess(playerId, rawText) {
    this.requirePhase('asking', 'lastGuess');
    if (playerId !== this.guesserId) throw new GameError('guesserOnly');
    const text = cleanText(rawText, 60);
    if (!text) throw new GameError('emptyText');
    const correct = this.matches(text);
    this.log.push({ kind: 'guess', text, correct, at: Date.now() });
    if (correct) return this.finish(true);
    if (this.phase === 'lastGuess') return this.finish(false);
    this.checkLimit();
  }

  /** Lets the answerers count a guess the fuzzy matching missed ("Spidey", a typo, a nickname…). */
  accept(playerId, index) {
    this.requirePhase('asking', 'lastGuess');
    if (playerId === this.guesserId) throw new GameError('notGuesser');
    const entry = this.log[index];
    if (entry?.kind !== 'guess' || entry.correct) throw new GameError('notNow');
    entry.correct = true;
    entry.acceptedBy = playerId;
    this.log = this.log.slice(0, index + 1);
    this.finish(true);
  }

  matches(text) {
    const { name, pt, aliases = [] } = this.character;
    const names = [name, pt, ...aliases].filter(Boolean);
    const guess = compact(text);
    return names.some((n) => roughlyEqual(text, n) || (compact(n).length >= 5 && guess.includes(compact(n))));
  }

  checkLimit() {
    if (this.phase === 'asking' && this.questionsUsed >= this.settings.questionLimit) this.phase = 'lastGuess';
  }

  finish(guessed, reason = null) {
    const questions = this.questionsUsed;
    this.result = { guessed, questions, reason };
    if (guessed) {
      this.addPoints(this.guesserId, Math.max(2, 10 - Math.floor(questions / 2)));
      for (const id of this.connectedPlayerIds()) if (id !== this.guesserId) this.addPoints(id, 1);
    }
    this.phase = 'reveal';
  }

  playersChanged() {
    if (this.phase !== 'reveal' && !this.inRoom(this.guesserId)) this.finish(false, 'guesserLeft');
  }

  characterName() {
    return this.language === 'pt' ? this.character.pt ?? this.character.name : this.character.name;
  }

  viewFor(playerId) {
    const isGuesser = playerId === this.guesserId;
    const revealed = this.phase === 'reveal';
    return {
      round: this.round,
      phase: this.phase,
      guesserId: this.guesserId,
      isGuesser,
      character:
        !isGuesser || revealed
          ? { name: this.characterName(), category: this.character.category, image: this.image }
          : null,
      questionLimit: this.settings.questionLimit,
      questionsUsed: this.questionsUsed,
      pending: Boolean(this.pendingQuestion),
      log: this.log.map(({ kind, text, answer, by, correct, acceptedBy }) => ({ kind, text, answer, by, correct, acceptedBy })),
      result: revealed ? this.result : null,
      deltas: revealed ? this.lastDeltas : {},
      scores: this.scoreboard(),
    };
  }
}

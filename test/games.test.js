import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BluffBank } from '../server/games/bluff-bank.js';
import { OddOneOut } from '../server/games/odd-one-out.js';
import { WhoAmI } from '../server/games/who-am-i.js';
import { Room } from '../server/rooms.js';
import { sanitizeSettings } from '../server/games/index.js';
import { roughlyEqual } from '../server/util.js';
import { WORD_PAIRS } from '../server/content/word-pairs.js';
import { BLUFF_PROMPTS } from '../server/content/bluff-prompts.js';
import { CATEGORIES, CHARACTERS } from '../server/content/characters.js';

test('content: enough pairs, prompts and characters, with no duplicates', () => {
  assert.ok(WORD_PAIRS.length >= 300);
  for (const language of ['en', 'pt']) {
    const pairs = WORD_PAIRS.map((p) => [...p[language]].map((w) => w.toLowerCase()).sort().join('|'));
    assert.equal(new Set(pairs).size, pairs.length, `duplicate ${language} word pair`);
    const questions = BLUFF_PROMPTS[language].map((p) => p.question.toLowerCase());
    assert.ok(questions.length >= 300, `${language} has ${questions.length} prompts`);
    assert.equal(new Set(questions).size, questions.length, `duplicate ${language} prompt`);
  }
  const titles = [];
  for (const { id } of CATEGORIES) {
    assert.ok(CHARACTERS[id].length >= 60, `${id} has ${CHARACTERS[id].length} characters`);
    titles.push(...CHARACTERS[id].map((ch) => (ch.wiki ?? ch.name).toLowerCase()));
  }
  assert.equal(new Set(titles).size, titles.length, 'duplicate character');
});

function roomWith(names, language = 'en') {
  const room = new Room('TEST', language);
  const players = names.map((name) => {
    const player = room.addPlayer(name);
    player.connected = true;
    return player;
  });
  return { room, ids: players.map((p) => p.id) };
}

const score = (game, id) => game.scores.get(id) ?? 0;

test('roughlyEqual forgives case, articles, plurals and small typos', () => {
  assert.ok(roughlyEqual('The Unicorn', 'unicorn'));
  assert.ok(roughlyEqual('Dolphin', 'dolphins'));
  assert.ok(roughlyEqual('flamboyence', 'Flamboyance'));
  assert.ok(!roughlyEqual('cat', 'car'));
  assert.ok(!roughlyEqual('Tea', 'Coffee'));
});

test('Odd One Out: one player gets the odd word, clues go in turn order', () => {
  const { room, ids } = roomWith(['Ana', 'Ben', 'Cy', 'Dee']);
  const game = new OddOneOut(room, { clueRounds: 1 });
  const words = ids.map((id) => game.viewFor(id).yourWord);
  assert.equal(new Set(words).size, 2);
  assert.equal(words.filter((w) => w === game.oddWord).length, 1);
  assert.equal(game.phase, 'clues');

  const notYou = game.order.find((id) => id !== game.currentTurn);
  assert.throws(() => game.handle(notYou, 'clue', { text: 'hello' }), /notYourTurn/);
  assert.throws(() => game.handle(game.currentTurn, 'clue', { text: 'two words' }), /oneWord/);
  const own = game.wordFor(game.currentTurn).split(' ')[0];
  assert.throws(() => game.handle(game.currentTurn, 'clue', { text: own }), /clueTooClose/);

  for (let i = 0; i < 4; i++) game.handle(game.currentTurn, 'clue', { text: `clue${i}` });
  assert.equal(game.phase, 'voting');
  assert.equal(game.clues.length, 4);
});

test('Odd One Out: catching the odd one scores voters, and a correct guess steals points', () => {
  const { room } = roomWith(['Ana', 'Ben', 'Cy', 'Dee']);
  const game = new OddOneOut(room, { clueRounds: 1 });
  while (game.phase === 'clues') game.handle(game.currentTurn, 'clue', { text: 'zzz' });
  const odd = game.oddId;
  const others = game.order.filter((id) => id !== odd);
  for (const id of others) game.handle(id, 'vote', { targetId: odd });
  game.handle(odd, 'vote', { targetId: others[0] });

  assert.equal(game.phase, 'guess');
  assert.equal(game.viewFor(odd).majorityWord, null, 'odd one must not see the majority word while guessing');
  game.handle(odd, 'guess', { text: game.majorityWord.toLowerCase() });
  assert.equal(game.phase, 'reveal');
  for (const id of others) assert.equal(score(game, id), 1);
  assert.equal(score(game, odd), 2);
});

test('Odd One Out: an odd one who escapes scores 3', () => {
  const { room } = roomWith(['Ana', 'Ben', 'Cy', 'Dee']);
  const game = new OddOneOut(room, { clueRounds: 1 });
  while (game.phase === 'clues') game.handle(game.currentTurn, 'clue', { text: 'zzz' });
  const odd = game.oddId;
  const [scapegoat, ...rest] = game.order.filter((id) => id !== odd);
  game.handle(odd, 'vote', { targetId: scapegoat });
  for (const id of rest) game.handle(id, 'vote', { targetId: scapegoat });
  game.handle(scapegoat, 'vote', { targetId: rest[0] });
  assert.equal(game.phase, 'reveal');
  assert.equal(score(game, odd), 3);
  assert.equal(game.result.caught, false);
});

test('Odd One Out: disconnected players are skipped and do not block voting', () => {
  const { room } = roomWith(['Ana', 'Ben', 'Cy', 'Dee']);
  const game = new OddOneOut(room, { clueRounds: 1 });
  const away = game.order[1];
  room.players.get(away).connected = false;
  game.playersChanged();
  game.handle(game.currentTurn, 'clue', { text: 'one' });
  assert.notEqual(game.currentTurn, away);
  while (game.phase === 'clues') game.handle(game.currentTurn, 'clue', { text: 'zzz' });
  assert.equal(game.clues.length, 3);
  const voters = game.order.filter((id) => id !== away);
  for (const id of voters) game.handle(id, 'vote', { targetId: voters.find((t) => t !== id) });
  assert.notEqual(game.phase, 'voting');
});

test('Odd One Out: host can skip a stuck turn and start the next round', () => {
  const { room, ids } = roomWith(['Ana', 'Ben', 'Cy']);
  const game = new OddOneOut(room, { clueRounds: 1 });
  const first = game.currentTurn;
  assert.throws(() => game.handle(ids[1], 'skip', {}, false), /hostOnly/);
  game.handle(ids[0], 'skip', {}, true);
  assert.notEqual(game.currentTurn, first);
  game.handle(ids[0], 'skip', {}, true);
  game.handle(ids[0], 'skip', {}, true);
  assert.equal(game.phase, 'voting');
  game.handle(ids[0], 'skip', {}, true);
  if (game.phase === 'guess') game.handle(ids[0], 'skip', {}, true);
  assert.equal(game.phase, 'reveal');
  game.handle(ids[0], 'next', {}, true);
  assert.equal(game.round, 2);
  assert.equal(game.phase, 'clues');
});

test('Bluff Bank: fakes are mixed with the truth and scored', () => {
  const { room, ids } = roomWith(['Ana', 'Ben', 'Cy']);
  const game = new BluffBank(room, {});
  const [a, b, c] = ids;
  assert.throws(() => game.handle(a, 'lie', { text: game.prompt.answer }), /lieIsTruth/);
  game.handle(a, 'lie', { text: 'A kind of hat' });
  game.handle(b, 'lie', { text: 'a kind of hat!' }); // same fake as Ana: merged
  assert.equal(game.phase, 'writing');
  game.handle(c, 'lie', { text: 'A small boat' });
  assert.equal(game.phase, 'voting');
  assert.equal(game.options.length, 3);

  const hat = game.options.find((o) => o.authors.includes(a));
  const boat = game.options.find((o) => o.authors.includes(c));
  const truth = game.options.find((o) => o.isTruth);
  assert.deepEqual(hat.authors.sort(), [a, b].sort());
  assert.equal(game.viewFor(a).options.some((o) => 'isTruth' in o), false, 'truth hidden while voting');
  assert.throws(() => game.handle(a, 'vote', { optionId: hat.id }), /ownFake/);

  game.handle(a, 'vote', { optionId: truth.id });
  game.handle(b, 'vote', { optionId: boat.id });
  game.handle(c, 'vote', { optionId: hat.id });
  assert.equal(game.phase, 'reveal');
  assert.equal(score(game, a), 2 + 1); // found truth, fooled Cy
  assert.equal(score(game, b), 1); // fooled Cy
  assert.equal(score(game, c), 1); // fooled Ben
});

test('Bluff Bank: a player leaving mid-round does not block the round', () => {
  const { room, ids } = roomWith(['Ana', 'Ben', 'Cy', 'Dee']);
  const game = (room.game = new BluffBank(room, {}));
  game.handle(ids[0], 'lie', { text: 'one' });
  game.handle(ids[1], 'lie', { text: 'two' });
  game.handle(ids[2], 'lie', { text: 'three' });
  room.removePlayer(ids[3]);
  assert.equal(game.phase, 'voting');
});

test('Room: host passes on when the host leaves, and games need enough players', () => {
  const { room, ids } = roomWith(['Ana', 'Ben']);
  assert.throws(() => room.handle(room.players.get(ids[0]), { type: 'start' }), /minPlayers/);
  assert.throws(() => room.handle(room.players.get(ids[1]), { type: 'start' }), /hostOnly/);
  assert.throws(() => room.addPlayer('ana'), /nameTaken/);
  room.removePlayer(ids[0]);
  assert.equal(room.hostId, ids[1]);
});

test('Odd One Out: votes are final once confirmed', () => {
  const { room } = roomWith(['Ana', 'Ben', 'Cy']);
  const game = new OddOneOut(room, { clueRounds: 1 });
  while (game.phase === 'clues') game.handle(game.currentTurn, 'clue', { text: 'zzz' });
  const [a, b, c] = game.order;
  game.handle(a, 'vote', { targetId: b });
  assert.throws(() => game.handle(a, 'vote', { targetId: c }), /alreadyVoted/);
});

test('Content follows the room language', () => {
  const { room } = roomWith(['Ana', 'Ben', 'Cy'], 'pt');
  const ooo = new OddOneOut(room, { clueRounds: 1 });
  assert.ok(ooo.majorityWord && ooo.oddWord);
  const bluff = new BluffBank(room, {});
  assert.ok(['word', 'group', 'fact'].includes(bluff.prompt.category));
  // Every Portuguese prompt must come from the Portuguese set
  const seen = new Set();
  for (let i = 0; i < 30; i++) {
    bluff.startRound();
    seen.add(bluff.prompt.question);
  }
  assert.ok([...seen].every((q) => !/^A group of/.test(q)));
});

function whoAmI(names = ['Ana', 'Ben', 'Cy'], settings = {}) {
  const { room, ids } = roomWith(names);
  const game = (room.game = new WhoAmI(room, sanitizeSettings('who-am-i', settings)));
  const others = ids.filter((id) => id !== game.guesserId);
  return { room, ids, game, guesser: game.guesserId, others };
}

test('Who Am I: only answerers see the character', () => {
  const { game, guesser, others } = whoAmI();
  assert.equal(game.viewFor(guesser).character, null);
  assert.ok(game.viewFor(others[0]).character.name);
});

test('Who Am I: typed and spoken questions are counted and answered', () => {
  const { game, guesser, others } = whoAmI();
  game.handle(guesser, 'ask', { text: 'Am I a real person?' });
  assert.throws(() => game.handle(guesser, 'ask', { text: 'Again?' }), /waitAnswer/);
  assert.throws(() => game.handle(guesser, 'answer', { value: 'yes' }), /notGuesser/);
  game.handle(others[0], 'answer', { value: 'no' });
  game.handle(others[1], 'answer', { value: 'yes' }); // a second answer to the same typed question
  assert.equal(game.log[0].answer, 'no');
  assert.equal(game.questionsUsed, 1);
  // Spoken question: two answerers pressing at once count once
  game.log[0].answeredAt -= 5000;
  game.handle(others[0], 'answer', { value: 'yes' });
  game.handle(others[1], 'answer', { value: 'yes' });
  assert.equal(game.questionsUsed, 2);
});

test('Who Am I: a correct guess scores, fewer questions score more', () => {
  const { game, guesser, others } = whoAmI();
  game.handle(guesser, 'guess', { text: 'Definitely Nobody' });
  assert.equal(game.phase, 'asking');
  game.handle(guesser, 'guess', { text: game.character.name.toLowerCase() });
  assert.equal(game.phase, 'reveal');
  assert.equal(game.result.guessed, true);
  assert.equal(score(game, guesser), 10); // one wrong guess = 1 question: 10 - floor(1/2)
  for (const id of others) assert.equal(score(game, id), 1);
});

test('Who Am I: answerers can accept a guess the matcher missed', () => {
  const { game, guesser, others } = whoAmI();
  game.handle(guesser, 'guess', { text: 'that one guy' });
  game.handle(others[0], 'accept', { index: 0 });
  assert.equal(game.phase, 'reveal');
  assert.equal(game.result.guessed, true);
});

test('Who Am I: hitting the question limit leaves one last guess', () => {
  const { game, guesser, others } = whoAmI(['Ana', 'Ben'], { questionLimit: 10 });
  for (let i = 0; i < 10; i++) {
    game.handle(guesser, 'ask', { text: `Question ${i}?` });
    game.handle(others[0], 'answer', { value: 'no' });
  }
  assert.equal(game.phase, 'lastGuess');
  assert.throws(() => game.handle(guesser, 'ask', { text: 'One more?' }), /notNow/);
  game.handle(guesser, 'guess', { text: 'Wrong Person Entirely' });
  assert.equal(game.phase, 'reveal');
  assert.equal(game.result.guessed, false);
  assert.equal(score(game, guesser), 0);
});

test('Who Am I: guesser rotates and categories filter the characters', () => {
  const { game, ids } = whoAmI(['Ana', 'Ben', 'Cy'], { categories: ['anime'] });
  const first = game.guesserId;
  game.handle(ids[0], 'skip', {}, true);
  game.handle(ids[0], 'next', {}, true);
  assert.notEqual(game.guesserId, first);
  assert.ok(game.pool.every((ch) => ch.category === 'anime'));
  assert.deepEqual(sanitizeSettings('who-am-i', { categories: [] }).categories.length, CATEGORIES.length);
});

test('Who Am I: Portuguese rooms show Portuguese names and accept both', () => {
  const { room, ids } = roomWith(['Ana', 'Ben'], 'pt');
  const game = new WhoAmI(room, sanitizeSettings('who-am-i', { categories: ['cartoons'] }));
  game.character = { name: 'SpongeBob SquarePants', pt: 'Bob Esponja', aliases: ['SpongeBob'], category: 'cartoons' };
  const answerer = ids.find((id) => id !== game.guesserId);
  assert.equal(game.viewFor(answerer).character.name, 'Bob Esponja');
  assert.ok(game.matches('bob esponja'));
  assert.ok(game.matches('Spongebob'));
});

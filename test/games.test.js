import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BluffBank } from '../server/games/bluff-bank.js';
import { OddOneOut } from '../server/games/odd-one-out.js';
import { Room } from '../server/rooms.js';
import { roughlyEqual } from '../server/util.js';

function roomWith(names) {
  const room = new Room('TEST');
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
  assert.throws(() => game.handle(notYou, 'clue', { text: 'hello' }), /not your turn/);
  assert.throws(() => game.handle(game.currentTurn, 'clue', { text: 'two words' }), /single word/);
  const own = game.wordFor(game.currentTurn).split(' ')[0];
  assert.throws(() => game.handle(game.currentTurn, 'clue', { text: own }), /Too close/);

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
  assert.throws(() => game.handle(ids[1], 'skip', {}, false), /Only the host/);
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
  assert.throws(() => game.handle(a, 'lie', { text: game.prompt.answer }), /real answer/);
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
  assert.throws(() => game.handle(a, 'vote', { optionId: hat.id }), /own fake/);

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
  assert.throws(() => room.handle(room.players.get(ids[0]), { type: 'start' }), /at least 3/);
  assert.throws(() => room.handle(room.players.get(ids[1]), { type: 'start' }), /Only the host/);
  assert.throws(() => room.addPlayer('ana'), /already has that name/);
  room.removePlayer(ids[0]);
  assert.equal(room.hostId, ids[1]);
});

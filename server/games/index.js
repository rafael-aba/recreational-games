import { BluffBank } from './bluff-bank.js';
import { OddOneOut } from './odd-one-out.js';

export const GAMES = new Map([OddOneOut, BluffBank].map((game) => [game.id, game]));

/** Public description of each game and its settings, for the lobby. */
export function gameCatalog() {
  return [...GAMES.values()].map((game) => ({
    id: game.id,
    title: game.title,
    minPlayers: game.minPlayers,
    settings: game.settings,
  }));
}

/** Fills in defaults and drops invalid values from a host's settings for a game. */
export function sanitizeSettings(gameId, input = {}) {
  const game = GAMES.get(gameId);
  const settings = {};
  for (const [key, spec] of Object.entries(game?.settings ?? {})) {
    const value = Number(input[key]);
    settings[key] = spec.options.includes(value) ? value : spec.default;
  }
  return settings;
}

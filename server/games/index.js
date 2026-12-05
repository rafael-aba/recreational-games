import { BluffBank } from './bluff-bank.js';
import { OddOneOut } from './odd-one-out.js';
import { WhoAmI } from './who-am-i.js';

export const GAMES = new Map([OddOneOut, BluffBank, WhoAmI].map((game) => [game.id, game]));

/** Public description of each game and its settings, for the lobby. Names are translated by the client. */
export function gameCatalog() {
  return [...GAMES.values()].map((game) => ({
    id: game.id,
    minPlayers: game.minPlayers,
    settings: game.settings,
  }));
}

/** Fills in defaults and drops invalid values from a host's settings for a game. */
export function sanitizeSettings(gameId, input = {}) {
  const game = GAMES.get(gameId);
  const settings = {};
  for (const [key, spec] of Object.entries(game?.settings ?? {})) {
    if (spec.type === 'multi') {
      const chosen = Array.isArray(input[key]) ? spec.options.filter((o) => input[key].includes(o)) : [];
      settings[key] = chosen.length ? chosen : [...spec.default];
    } else {
      const value = Number(input[key]);
      settings[key] = spec.options.includes(value) ? value : spec.default;
    }
  }
  return settings;
}

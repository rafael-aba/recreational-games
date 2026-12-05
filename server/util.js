import { randomInt, randomUUID } from 'node:crypto';

/** An expected, player-facing error. `code` is translated by the client (see ERRORS in public/i18n.js). */
export class GameError extends Error {
  constructor(code, params = {}) {
    super(code);
    this.code = code;
    this.params = params;
  }
}

export function newId() {
  return randomUUID();
}

export function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function pickRandom(items) {
  return items[randomInt(items.length)];
}

export function randomIndex(length) {
  return randomInt(length);
}

/** Picks a random entry whose index is not in `used`, resetting `used` once everything was seen. */
export function pickUnused(items, used) {
  if (used.size >= items.length) used.clear();
  const available = [];
  for (let i = 0; i < items.length; i++) if (!used.has(i)) available.push(i);
  const index = pickRandom(available);
  used.add(index);
  return items[index];
}

/** Lowercase, strip accents and punctuation, collapse whitespace. */
export function normalize(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Like normalize, but also drops articles and whitespace entirely, for "is this the same answer" checks. */
export function compact(text) {
  return normalize(text)
    .split(' ')
    .filter((word) => !['a', 'an', 'the'].includes(word))
    .join('');
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  return prev[b.length];
}

/** Forgiving comparison: ignores case, punctuation, articles, a trailing plural "s" and small typos. */
export function roughlyEqual(a, b) {
  const x = compact(a).replace(/s$/, '');
  const y = compact(b).replace(/s$/, '');
  if (!x || !y) return false;
  if (x === y) return true;
  const allowed = Math.min(x.length, y.length) >= 6 ? 2 : Math.min(x.length, y.length) >= 4 ? 1 : 0;
  return levenshtein(x, y) <= allowed;
}

/** Trims and collapses whitespace, and enforces a maximum length. */
export function cleanText(text, maxLength) {
  const cleaned = String(text ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, maxLength);
}

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O, to avoid confusion with 1 and 0

export function roomCode(length = 4) {
  let code = '';
  for (let i = 0; i < length; i++) code += CODE_LETTERS[randomInt(CODE_LETTERS.length)];
  return code;
}

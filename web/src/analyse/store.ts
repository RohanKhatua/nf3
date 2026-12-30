// Imported games and their analysis, kept in this browser (localStorage).
import type { ImportedGame } from './import';

const STORAGE_KEY = 'nf3.analyse.v1';
export const MAX_GAMES = 20;

/** `games` with `game` first, keeping the analysis it already had; the oldest drop off. */
export function withGame(games: readonly ImportedGame[], game: ImportedGame): ImportedGame[] {
  const old = games.find((g) => g.id === game.id);
  return [old ? { ...game, evals: old.evals } : game, ...games.filter((g) => g !== old)].slice(0, MAX_GAMES);
}

function isGame(g: unknown): g is ImportedGame {
  if (!g || typeof g !== 'object') return false;
  const o = g as Partial<ImportedGame>;
  return (
    typeof o.id === 'string' &&
    typeof o.startFen === 'string' &&
    typeof o.white?.name === 'string' &&
    typeof o.black?.name === 'string' &&
    Array.isArray(o.moves) &&
    Array.isArray(o.sans) &&
    Array.isArray(o.evals) &&
    o.sans.length === o.moves.length &&
    o.evals.length === o.moves.length + 1
  );
}

export function loadGames(): ImportedGame[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(isGame).slice(0, MAX_GAMES) : [];
  } catch {
    return [];
  }
}

export function saveGames(games: readonly ImportedGame[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(games));
  } catch {
    // Private browsing or storage full: the games last for this visit only.
  }
}

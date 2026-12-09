// What you've learned, kept in this browser (localStorage), with spaced
// repetition: a line played from memory without a mistake comes back after
// 1, 3, 7, 14 and then 30 days; a mistake sends it back to the start.

export interface LineProgress {
  /** 0 until a clean run from memory; then one step further along INTERVAL_DAYS per clean run. */
  box: number;
  /** When it's next due, in ms since the epoch. */
  due: number;
  /** Runs finished, any mode. */
  runs: number;
  /** Runs finished with no mistakes from memory. */
  clean: number;
}

export type Progress = Record<string, LineProgress>;

export const INTERVAL_DAYS = [0, 1, 3, 7, 14, 30] as const;
const DAY = 24 * 60 * 60 * 1000;

/** Next state after a run from memory (`drill`) or with the moves shown (not `drill`). */
export function afterRun(prev: LineProgress | undefined, drill: boolean, mistakes: number, now: number): LineProgress {
  const p = prev ?? { box: 0, due: now, runs: 0, clean: 0 };
  const runs = p.runs + 1;
  // Learning with the moves shown teaches the line but doesn't count as remembering it.
  if (!drill) return { ...p, runs };
  if (mistakes > 0) return { box: 0, due: now, runs, clean: p.clean };
  const box = Math.min(p.box + 1, INTERVAL_DAYS.length - 1);
  return { box, due: now + INTERVAL_DAYS[box]! * DAY, runs, clean: p.clean + 1 };
}

export type LineStatus = 'new' | 'due' | 'learned';

export function lineStatus(p: LineProgress | undefined, now: number): LineStatus {
  if (!p || p.clean === 0) return 'new';
  return p.due <= now ? 'due' : 'learned';
}

/** "today", "tomorrow", "in 6 days". */
export function dueText(p: LineProgress, now: number): string {
  const days = Math.ceil((p.due - now) / DAY);
  if (days <= 0) return 'today';
  return days === 1 ? 'tomorrow' : `in ${days} days`;
}

/**
 * The line to practise next among `keys`, in order: lines due for review
 * (most overdue first), then lines you've started but not yet played from
 * memory, then new ones in course order. Null when everything is learned and
 * not yet due.
 */
export function nextLine(keys: readonly string[], progress: Progress, now: number, skip?: string): string | null {
  const candidates = keys.filter((k) => k !== skip);
  const due = candidates
    .filter((k) => lineStatus(progress[k], now) === 'due')
    .sort((a, b) => progress[a]!.due - progress[b]!.due);
  if (due.length > 0) return due[0]!;
  const started = candidates.find((k) => progress[k] && lineStatus(progress[k], now) === 'new');
  if (started) return started;
  return candidates.find((k) => !progress[k]) ?? null;
}

const STORAGE_KEY = 'nf3.trainer.v1';

export function loadProgress(): Progress {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? (parsed as Progress) : {};
  } catch {
    return {};
  }
}

export function saveProgress(progress: Progress): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Private browsing or storage full: progress lasts for this visit only.
  }
}

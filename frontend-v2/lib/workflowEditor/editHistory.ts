/**
 * Undo/redo history for the Workflow editor's draft — pure, so it can be unit
 * tested without React. `T` is a snapshot of everything the author edits.
 *
 * Consecutive edits with the same `key` (e.g. typing in one node's config or
 * in main.py) within `COALESCE_MS` collapse into one undo step, so Undo
 * reverts a burst of typing rather than one keystroke.
 */
export interface EditHistory<T> {
  past: T[];
  future: T[];
  lastKey: string | null;
  lastAt: number;
}

export const HISTORY_LIMIT = 100;
export const COALESCE_MS = 1000;

export function emptyHistory<T>(): EditHistory<T> {
  return { past: [], future: [], lastKey: null, lastAt: 0 };
}

/** Record `before` (the state just before an edit) as an undo step. */
export function recordEdit<T>(history: EditHistory<T>, before: T, key: string, now: number): EditHistory<T> {
  const coalesce =
    history.lastKey === key && now - history.lastAt < COALESCE_MS && history.past.length > 0;
  if (coalesce) return { ...history, future: [], lastAt: now };
  const past = [...history.past, before].slice(-HISTORY_LIMIT);
  return { past, future: [], lastKey: key, lastAt: now };
}

/** Step back: returns the state to restore, or null when there is nothing to undo. */
export function undoEdit<T>(history: EditHistory<T>, current: T): { history: EditHistory<T>; state: T } | null {
  if (history.past.length === 0) return null;
  const state = history.past[history.past.length - 1];
  return {
    state,
    history: { past: history.past.slice(0, -1), future: [current, ...history.future], lastKey: null, lastAt: 0 },
  };
}

/** Step forward again after an undo; null when there is nothing to redo. */
export function redoEdit<T>(history: EditHistory<T>, current: T): { history: EditHistory<T>; state: T } | null {
  if (history.future.length === 0) return null;
  const [state, ...future] = history.future;
  return {
    state,
    history: { past: [...history.past, current].slice(-HISTORY_LIMIT), future, lastKey: null, lastAt: 0 },
  };
}

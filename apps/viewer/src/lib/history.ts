/**
 * history.ts — Milestone C2: a small immutable undo/redo stack for
 * annotation actions (add / delete / edit measurement, delete-all).
 *
 * Pure functions only: the stack is a plain value
 * `{ past: T[]; present: T; future: T[] }`, so the App keeps it in
 * React state and every transition returns a new stack. `T` is the
 * whole measurements list (a snapshot per action) — simple, correct,
 * and cheap at annotation scale (tens of records, not thousands).
 * The stack is capped (`MAX_HISTORY`, default 50) so a long session
 * cannot grow memory without bound; the oldest snapshot is dropped
 * when the cap is exceeded.
 */

export interface UndoStack<T> {
  past: T[];
  present: T;
  future: T[];
}

export const MAX_HISTORY = 50;

export function createUndoStack<T>(initial: T): UndoStack<T> {
  return { past: [], present: initial, future: [] };
}

/**
 * Record a new state: the current present becomes the newest past
 * entry, the future (redo) is cleared — a new action after an undo
 * discards the redo branch, as in a standard editor.
 * No-op when `next` is referentially equal to `present`.
 */
export function pushHistory<T>(
  stack: UndoStack<T>,
  next: T,
  maxHistory: number = MAX_HISTORY,
): UndoStack<T> {
  if (next === stack.present) return stack;
  const past = [...stack.past, stack.present];
  const trimmed = past.length > maxHistory ? past.slice(past.length - maxHistory) : past;
  return { past: trimmed, present: next, future: [] };
}

export function canUndo<T>(stack: UndoStack<T>): boolean {
  return stack.past.length > 0;
}

export function canRedo<T>(stack: UndoStack<T>): boolean {
  return stack.future.length > 0;
}

/** Step back one action; no-op when there is nothing to undo. */
export function undo<T>(stack: UndoStack<T>): UndoStack<T> {
  if (stack.past.length === 0) return stack;
  const previous = stack.past[stack.past.length - 1];
  return {
    past: stack.past.slice(0, -1),
    present: previous,
    future: [stack.present, ...stack.future],
  };
}

/** Step forward one action; no-op when there is nothing to redo. */
export function redo<T>(stack: UndoStack<T>): UndoStack<T> {
  if (stack.future.length === 0) return stack;
  const next = stack.future[0];
  return {
    past: [...stack.past, stack.present],
    present: next,
    future: stack.future.slice(1),
  };
}

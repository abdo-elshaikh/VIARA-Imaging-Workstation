import { describe, expect, it } from 'vitest';
import {
  canRedo,
  canUndo,
  createUndoStack,
  pushHistory,
  redo,
  undo,
  MAX_HISTORY,
} from './history';

describe('undo/redo stack', () => {
  it('starts with no undo or redo available', () => {
    const stack = createUndoStack<string[]>([]);
    expect(canUndo(stack)).toBe(false);
    expect(canRedo(stack)).toBe(false);
    expect(undo(stack)).toBe(stack);
    expect(redo(stack)).toBe(stack);
  });

  it('push records the previous state and undo restores it', () => {
    let stack = createUndoStack<string[]>([]);
    stack = pushHistory(stack, ['a']);
    stack = pushHistory(stack, ['a', 'b']);
    expect(stack.present).toEqual(['a', 'b']);
    expect(canUndo(stack)).toBe(true);
    stack = undo(stack);
    expect(stack.present).toEqual(['a']);
    stack = undo(stack);
    expect(stack.present).toEqual([]);
    expect(canUndo(stack)).toBe(false);
  });

  it('redo re-applies an undone action', () => {
    let stack = createUndoStack<number[]>([1]);
    stack = pushHistory(stack, [1, 2]);
    stack = undo(stack);
    expect(stack.present).toEqual([1]);
    expect(canRedo(stack)).toBe(true);
    stack = redo(stack);
    expect(stack.present).toEqual([1, 2]);
    expect(canRedo(stack)).toBe(false);
  });

  it('a new action after undo clears the redo branch', () => {
    let stack = createUndoStack<number[]>([1]);
    stack = pushHistory(stack, [1, 2]);
    stack = pushHistory(stack, [1, 2, 3]);
    stack = undo(stack);
    stack = undo(stack);
    expect(stack.present).toEqual([1]);
    stack = pushHistory(stack, [1, 9]);
    expect(stack.present).toEqual([1, 9]);
    expect(canRedo(stack)).toBe(false);
  });

  it('pushing an identical (same-reference) state is a no-op', () => {
    const initial: number[] = [1];
    const stack = createUndoStack(initial);
    expect(pushHistory(stack, initial)).toBe(stack);
    expect(canUndo(pushHistory(stack, initial))).toBe(false);
  });

  it('caps the history at MAX_HISTORY, dropping the oldest snapshot', () => {
    let stack = createUndoStack<number[]>([0]);
    for (let i = 1; i <= MAX_HISTORY + 5; i++) {
      stack = pushHistory(stack, [i]);
    }
    expect(stack.past.length).toBe(MAX_HISTORY);
    // 55 pushes create snapshots [0..54]; capped to the newest 50,
    // so the oldest retained snapshot is [5].
    expect(stack.past[0]).toEqual([5]);
    expect(stack.present).toEqual([MAX_HISTORY + 5]);
  });

  it('undo/redo past the ends are no-ops', () => {
    let stack = createUndoStack<number[]>([1]);
    stack = pushHistory(stack, [1, 2]);
    stack = undo(stack);
    expect(undo(stack)).toEqual(stack);
    stack = redo(stack);
    expect(redo(stack)).toEqual(stack);
  });
});

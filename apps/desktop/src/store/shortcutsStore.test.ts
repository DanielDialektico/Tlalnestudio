import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SHORTCUTS, eventToCombo, useShortcutsStore } from './shortcutsStore';

describe('shortcutsStore', () => {
  beforeEach(() => {
    useShortcutsStore.getState().resetDefaults();
  });

  it('normalizes keyboard event combinations accurately', () => {
    expect(eventToCombo({ key: ' ', code: 'Space' })).toBe('Space');
    expect(eventToCombo({ key: 'K', ctrlKey: true })).toBe('ctrl+k');
    expect(eventToCombo({ key: 'Delete', shiftKey: true })).toBe('shift+Delete');
  });

  it('allows rebinding shortcuts and restoring Premiere defaults', () => {
    useShortcutsStore.getState().setShortcut('toolBlade', 'b');
    expect(useShortcutsStore.getState().bindings.toolBlade).toBe('b');

    useShortcutsStore.getState().resetDefaults();
    expect(useShortcutsStore.getState().bindings.toolBlade).toBe(DEFAULT_SHORTCUTS.toolBlade);
  });
});

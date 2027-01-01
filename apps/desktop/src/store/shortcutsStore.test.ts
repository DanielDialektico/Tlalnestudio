import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SHORTCUTS, eventToCombo, formatCombo, mergeSavedShortcuts, useShortcutsStore } from './shortcutsStore';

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

describe('atajos nuevos sobre los guardados', () => {
  it('libera la F de fábrica y respeta las teclas que eligió el usuario', () => {
    const merged = mergeSavedShortcuts({ freezeFrame: 'f', toolBlade: 'q' });
    expect(merged.freezeFrame).toBe('');
    expect(merged.matchFrame).toBe('f');
    expect(merged.toolBlade).toBe('q');
    expect(merged.trimStartToPlayhead).toBe('');
  });

  it('no hay dos acciones de fábrica con la misma tecla', () => {
    const combos = Object.values(DEFAULT_SHORTCUTS).filter(Boolean).map((c) => c.toLowerCase());
    expect(new Set(combos).size).toBe(combos.length);
  });

  it('reasignar una tecla usada deja libre la acción anterior', () => {
    useShortcutsStore.getState().setShortcut('toolBlade', 'v');
    expect(useShortcutsStore.getState().bindings.toolSelect).toBe('');
    useShortcutsStore.getState().resetDefaults();
  });

  it('muestra las teclas como se leen en el teclado', () => {
    expect(formatCombo('ctrl+shift+k')).toBe('Ctrl+Mayús+K');
    expect(formatCombo('shift++')).toBe('Mayús++');
    expect(formatCombo('')).toBe('Sin asignar');
  });
});
